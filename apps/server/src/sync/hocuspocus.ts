import { OutgoingMessage, Server as HocuspocusServer } from "@hocuspocus/server";
import type { Server as HttpServer, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import * as Y from "yjs";
import mongoose from "mongoose";
import { isAllowedOrigin } from "./origin.js";
import { getClientIp, syncUpgradeRateLimiter } from "./rateLimiter.js";
import {
  ConnectionRateLimiter,
  RateLimitError,
  connectionRateLimiter,
} from "./connectionRateLimiter.js";
import { resolvePrincipalFromCookies } from "../auth/sessionPrincipal.js";
import type { Principal } from "../middleware/identity.js";
import {
  syncRegistry,
  type CapacityStats,
  type RoomCapacityStat,
} from "./syncRegistry.js";
import { documentLoadWaiters } from "./documentWaiters.js";

export type { RoomCapacityStat };
export { documentLoadWaiters };
import {
  loadDocument,
  queueUpdate,
  flushRoom,
  startSnapshotInterval,
  stopSnapshotInterval,
  stopAllSnapshotIntervals,
  drainPersistenceAndSnapshot,
  getPendingPersistenceStats,
  registerLoadedDocument,
  unregisterLoadedDocument,
  setDocumentFinalizeHook,
  getActiveLoadedDocuments,
  isRoomPersistencePending,
  hasSnapshotInterval,
  tryReserveAdmission,
  releaseAdmissionReservation,
  clearAdmissionReservations,
  type PersistenceStats,
} from "./persistence.js";
import { roomRepo } from "../repos/roomRepo.js";
import { roomBanRepo } from "../repos/roomBanRepo.js";
import { roomKickRepo } from "../repos/roomKickRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { clientMapRepo } from "../repos/clientMapRepo.js";
import { rootLogger } from "../middleware/logger.js";
import type { IRoom } from "../models/rooms.js";
import type { IRoomMember } from "../models/room_members.js";
import type { RateLimiterStats } from "./connectionRateLimiter.js";

export interface ConnectionStats {
  /** Total physical active WebSocket connections across all rooms */
  activeConnections: number;
  /** Total active rooms with at least one connection */
  activeRooms: number;
  /** Total loaded Yjs documents in memory */
  activeDocuments: number;
  /** Total pending slot reservations during handshake */
  pendingReservations: number;
  /** Cumulative count of upgrade handshakes rejected (bad origin, IP limited, shutting down) */
  upgradeRejections: number;
  /** Cumulative count of onAuthenticate failures (capacity, invalid doc, auth error, shutting down) */
  authenticationFailures: number;
  /** Cumulative count of connections terminated due to rate limit violation */
  rateLimitTerminations: number;
}

export interface SyncServerStats {
  /** Server lifecycle status: 'running' | 'shutting_down' | 'drained' | 'destroyed' */
  status: "running" | "shutting_down" | "drained" | "destroyed";
  /** System uptime of the sync server in seconds */
  uptimeSeconds: number;
  /** Connection metrics */
  connections: ConnectionStats;
  /** Room capacity utilization across active rooms */
  capacity: CapacityStats;
  /** Persistence queue and database durability health */
  persistence: PersistenceStats;
  /** Rate limiter operational metrics */
  rateLimiter: RateLimiterStats & { upgradeIpRateLimitRejections: number };
}

export interface ShutdownOptions {
  drainTimeoutMs?: number;
  forceTimeoutMs?: number;
}

export interface SyncServerInstance {
  server: HocuspocusServer;
  getStats: () => SyncServerStats;
  drainAndShutdown: (options?: ShutdownOptions) => Promise<void>;
  destroy: () => Promise<void>;
  isShuttingDown: () => boolean;
  recordUpgradeRejection: () => void;
}

export interface CreateSyncServerOptions {
  requireAuth?: boolean;
  rateLimiter?: ConnectionRateLimiter;
}

export interface SyncConnectionContext {
  principal?: Principal;
  member?: IRoomMember;
  room?: IRoom;
  readOnly?: boolean;
  reservationToken?: string;
  [key: string]: unknown;
}

let activeSyncInstance: SyncServerInstance | undefined;

/**
 * Returns operational statistics for the active sync server instance.
 * Safe for operational monitoring; never exposes credentials, tokens, or document content.
 */
export function getSyncServerStats(): SyncServerStats {
  if (activeSyncInstance) {
    return activeSyncInstance.getStats();
  }
  return {
    status: "destroyed",
    uptimeSeconds: 0,
    connections: {
      activeConnections: 0,
      activeRooms: 0,
      activeDocuments: 0,
      pendingReservations: 0,
      upgradeRejections: 0,
      authenticationFailures: 0,
      rateLimitTerminations: 0,
    },
    capacity: {
      totalActiveRooms: 0,
      totalActiveConnections: 0,
      totalPendingReservations: 0,
      maxConnectionsPerRoom: 6,
      roomsWithActiveConnections: 0,
      rooms: [],
    },
    persistence: {
      pendingUpdates: 0,
      queuedUpdates: 0,
      inFlightUpdates: 0,
      roomsWithPendingUpdates: 0,
      oldestPendingAgeMs: 0,
      flushesCompleted: 0,
      flushFailures: 0,
      snapshotsSaved: 0,
      snapshotFailures: 0,
      activeSnapshotOperations: 0,
    },
    rateLimiter: {
      trackedConnections: 0,
      maxEntries: 10_000,
      rejections: {
        messageRateLimit: 0,
        byteRateLimit: 0,
        capacityExceeded: 0,
        invalidSocketIdentity: 0,
        total: 0,
      },
      upgradeIpRateLimitRejections: 0,
    },
  };
}

/**
 * Creates a Hocuspocus server instance configured with maxPayload, authentication,
 * author attribution tracking, and persistence hooks.
 */
export function createSyncServer(
  options: CreateSyncServerOptions = {}
): SyncServerInstance {
  const requireAuth = options.requireAuth ?? true;
  const rateLimiter = options.rateLimiter ?? connectionRateLimiter;

  const startedAt = Date.now();
  let status: "running" | "shutting_down" | "drained" | "destroyed" = "running";
  let isShuttingDown = false;
  let upgradeRejections = 0;
  let authenticationFailures = 0;
  let rateLimitTerminations = 0;
  let shutdownPromise: Promise<void> | null = null;

  const server = new HocuspocusServer({
    websocketOptions: {
      maxPayload: 1048576, // 1 MB WebSocket frame limit enforced at framing layer
    },
    async onAuthenticate(data) {
      try {
        if (isShuttingDown) {
          throw new Error("Server is shutting down");
        }

        // 1. Validate documentName is a valid 24-character hex MongoDB ObjectId
        if (!/^[0-9a-fA-F]{24}$/.test(data.documentName)) {
          throw new Error("Invalid room document id");
        }

        const roomId = data.documentName;

        // 2. Synchronous per-room capacity reservation (ROOM-4: max 6 active connections)
        const reservation = syncRegistry.reserveSlot(roomId, data.socketId);
        if (!reservation.success) {
          const err = new Error("Room capacity exceeded: maximum 6 active connections");
          (err as unknown as { reason: string }).reason =
            reservation.reason ?? "room_capacity_exceeded";
          throw err;
        }
        const reservationToken = reservation.token;
        const context = data.context as SyncConnectionContext;
        context.reservationToken = reservationToken;
        documentLoadWaiters.addWaiter(roomId, data.socketId);

        // 2b. Register early transport closure detection to immediately reclaim reservations if the physical socket closes
        const rawRequest = data.request as unknown as
          { socket?: import("node:net").Socket } | undefined;
        const rawWs = (
          data as unknown as {
            connection?: { webSocket?: import("node:events").EventEmitter };
          }
        ).connection?.webSocket;
        const transportTarget = rawRequest?.socket ?? rawWs;

        if (transportTarget) {
          const registered = syncRegistry.registerTransportCloseListener(
            roomId,
            data.socketId,
            reservationToken,
            transportTarget,
            () => {
              documentLoadWaiters.removeWaiter(roomId, data.socketId);
              const hasActiveConn = !!syncRegistry.getConnection(data.socketId);
              const hasOtherReservation =
                syncRegistry.getReservation(data.socketId) !== undefined;
              if (!hasActiveConn && !hasOtherReservation) {
                rateLimiter.cleanup(data.socketId);
              }
            }
          );
          if (
            !registered &&
            !syncRegistry.isReservationValid(roomId, data.socketId, reservationToken)
          ) {
            documentLoadWaiters.removeWaiter(roomId, data.socketId);
            const err = new Error("Transport socket disconnected during authentication");
            (err as unknown as { reason: string }).reason = "socket_closed";
            throw err;
          }
        }

        if (requireAuth) {
          let cookieHeader: string | undefined;

          // In Hocuspocus crossws adapter, requestHeaders may be a web standard Headers object or plain object
          if (
            data.requestHeaders &&
            typeof (data.requestHeaders as unknown as { get?: unknown }).get ===
              "function"
          ) {
            cookieHeader =
              (
                data.requestHeaders as unknown as {
                  get: (name: string) => string | null;
                }
              ).get("cookie") ?? undefined;
          } else if (data.requestHeaders && typeof data.requestHeaders === "object") {
            cookieHeader = (
              data.requestHeaders as unknown as Record<string, string | undefined>
            )["cookie"];
          }

          if (
            !cookieHeader &&
            data.request &&
            typeof data.request === "object" &&
            "headers" in data.request
          ) {
            cookieHeader = (data.request as unknown as IncomingMessage).headers["cookie"];
          }

          const authResult = await resolvePrincipalFromCookies(cookieHeader, roomId);

          if (isShuttingDown) {
            throw new Error("Server is shutting down");
          }

          if (!syncRegistry.isReservationValid(roomId, data.socketId, reservationToken)) {
            throw new Error("Authentication reservation expired or cancelled");
          }

          if (!authResult.success) {
            const err = new Error(`Authentication failed: ${authResult.reason}`);
            (err as unknown as { reason: string }).reason = authResult.reason;
            throw err;
          }

          const principal = authResult.principal;

          if (!syncRegistry.isReservationValid(roomId, data.socketId, reservationToken)) {
            throw new Error("Authentication reservation expired or cancelled");
          }

          // Associate member with this reservation early so member-based cleanup/cancels can find it
          syncRegistry.assignMemberToReservation(
            data.socketId,
            principal.id,
            roomId,
            reservationToken
          );

          // Verify room exists in database
          const room = await roomRepo.findById(roomId);
          if (isShuttingDown) {
            throw new Error("Server is shutting down");
          }
          if (!syncRegistry.isReservationValid(roomId, data.socketId, reservationToken)) {
            throw new Error("Authentication reservation expired or cancelled");
          }
          if (!room || room.status === "deleted") {
            const err = new Error("Room not found");
            (err as unknown as { reason: string }).reason = "room_not_found";
            throw err;
          }
          syncRegistry.updateRoomLifecycle(
            roomId,
            room.status,
            room.type,
            room.startedAt,
            room.settings?.candidateCanEdit
          );

          // Verify principal is not permanently banned from the room (P0-D / AC-10)
          const isBanned = await roomBanRepo.isBanned(
            roomId,
            principal.type,
            principal.id
          );
          if (isBanned) {
            const err = new Error("Forbidden: permanently banned from this room");
            (err as unknown as { reason: string }).reason = "banned";
            throw err;
          }

          // Verify principal is not temporarily kicked from the room
          const isKicked = await roomKickRepo.isKicked(
            roomId,
            principal.type,
            principal.id
          );
          if (isKicked) {
            const err = new Error("Forbidden: temporarily kicked from this room");
            (err as unknown as { reason: string }).reason = "kicked";
            throw err;
          }

          // Verify member is part of the room
          const member = await roomMemberRepo.findMember(roomId, principal.id);
          if (isShuttingDown) {
            throw new Error("Server is shutting down");
          }
          if (!syncRegistry.isReservationValid(roomId, data.socketId, reservationToken)) {
            throw new Error("Authentication reservation expired or cancelled");
          }
          if (!member) {
            const err = new Error("Forbidden: not a member of this room");
            (err as unknown as { reason: string }).reason = "not_room_member";
            throw err;
          }

          // 3a. Distinct member limit (ROOM-4: max 6 distinct members)
          if (!syncRegistry.checkDistinctMemberLimit(roomId, principal.id)) {
            const err = new Error(
              "Room member limit exceeded: maximum 6 distinct members"
            );
            (err as unknown as { reason: string }).reason = "room_member_limit_exceeded";
            throw err;
          }

          // 3b. Per-member connection limit (max 3 connections per member in this room)
          if (
            !syncRegistry.checkMemberLimit(
              roomId,
              principal.id,
              Date.now(),
              data.socketId
            )
          ) {
            const err = new Error(
              "Member connection limit exceeded: maximum 3 connections per member"
            );
            (err as unknown as { reason: string }).reason =
              "member_connection_limit_exceeded";
            throw err;
          }

          // 4. Server-enforced read-only check (separate permanent read-only from transient backpressure)
          let isPermanentlyReadOnly =
            syncRegistry.isRoomPermanentlyReadOnly(roomId) ||
            room.status === "ended" ||
            room.status === "archived" ||
            member.role === "viewer";

          // In interview room, candidate is read-only before Start, when candidateCanEdit is false, or after End (PRD INT-7 / INT-8)
          if (
            room.type === "interview" &&
            member.role === "candidate" &&
            (!room.startedAt ||
              room.status !== "live" ||
              room.settings?.candidateCanEdit === false)
          ) {
            isPermanentlyReadOnly = true;
          }

          if (isPermanentlyReadOnly || syncRegistry.isRoomBackpressured(roomId)) {
            data.connectionConfig.readOnly = true;
          }

          if (isShuttingDown) {
            throw new Error("Server is shutting down");
          }

          if (!syncRegistry.isReservationValid(roomId, data.socketId, reservationToken)) {
            throw new Error("Authentication reservation expired or cancelled");
          }

          context.principal = principal;
          context.member = member;
          context.room = room;
          context.readOnly = isPermanentlyReadOnly;
        } else {
          if (isShuttingDown) {
            throw new Error("Server is shutting down");
          }

          // If auth is disabled (e.g. mock/spike/test), assign mock principal.
          // Preserve a deterministic identity across reconnects when a safe client token is supplied.
          const rawToken =
            typeof data.token === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(data.token)
              ? data.token
              : undefined;
          const mockMemberId = `anon_${rawToken ?? data.socketId}`;
          syncRegistry.assignMemberToReservation(
            data.socketId,
            mockMemberId,
            roomId,
            reservationToken
          );
          context.principal = {
            type: "user",
            id: mockMemberId,
            displayName: "Anonymous Test",
            role: "user",
            user: {
              id: mockMemberId,
              displayName: "Anonymous Test",
              role: "user",
            } as unknown as import("../models/users.js").IUser,
          };
          if (syncRegistry.isRoomReadOnly(roomId)) {
            data.connectionConfig.readOnly = true;
          }
          // Only mark context.readOnly permanently when the room itself is permanently read-only,
          // never for transient persistence backpressure.
          if (syncRegistry.isRoomPermanentlyReadOnly(roomId)) {
            context.readOnly = true;
          }
        }
      } catch (err) {
        authenticationFailures++;
        documentLoadWaiters.removeWaiter(data.documentName, data.socketId);
        // Guarantee slot reservation and rate-limiter state are released on every error/failure path
        syncRegistry.cancelReservation(data.socketId, data.documentName);
        const hasActiveConn = !!syncRegistry.getConnection(data.socketId);
        const hasOtherReservation =
          syncRegistry.getReservation(data.socketId) !== undefined;
        if (!hasActiveConn && !hasOtherReservation) {
          rateLimiter.cleanup(data.socketId);
        }
        throw err;
      }
    },
    async connected(data) {
      documentLoadWaiters.removeWaiter(data.documentName, data.socketId);

      if (isShuttingDown) {
        syncRegistry.cancelReservation(data.socketId, data.documentName);
        const hasActiveConn = !!syncRegistry.getConnection(data.socketId);
        const hasOtherReservation =
          syncRegistry.getReservation(data.socketId) !== undefined;
        if (!hasActiveConn && !hasOtherReservation) {
          rateLimiter.cleanup(data.socketId);
        }
        try {
          data.connection?.webSocket?.close(1001, "server_shutting_down");
        } catch {
          // ignore
        }
        return;
      }

      const context = data.context as SyncConnectionContext;
      const memberId = context.principal?.id ?? `anon_${data.socketId}`;
      const principal = context.principal ?? {
        type: "user",
        id: memberId,
        displayName: "Anonymous",
        role: "user",
        user: {
          id: memberId,
          displayName: "Anonymous",
          role: "user",
        } as unknown as import("../models/users.js").IUser,
      };
      const memberRole = context.member?.role;
      const promoResult = syncRegistry.promoteReservation(
        data.socketId,
        data.documentName,
        memberId,
        principal,
        data.connection,
        memberRole,
        context?.reservationToken
      );

      if (!promoResult.success) {
        syncRegistry.cancelReservation(data.socketId, data.documentName);
        const hasActiveConn = !!syncRegistry.getConnection(data.socketId);
        const hasOtherReservation =
          syncRegistry.getReservation(data.socketId) !== undefined;
        if (!hasActiveConn && !hasOtherReservation) {
          rateLimiter.cleanup(data.socketId);
        }
        const closeCode = promoResult.reason === "server_shutting_down" ? 1001 : 4003;
        try {
          data.connection?.webSocket?.close(
            closeCode,
            promoResult.reason ?? "promotion_failed"
          );
        } catch {
          // ignore
        }
        return;
      }

      // Ensure the document is registered as loaded in persistence registry
      const loadedDoc =
        (data as unknown as { document?: Y.Doc }).document ??
        data.instance.documents?.get(data.documentName);
      if (loadedDoc) {
        registerLoadedDocument(data.documentName, loadedDoc);
        if (!hasSnapshotInterval(data.documentName)) {
          startSnapshotInterval(data.documentName, loadedDoc);
        }
      }
    },
    async onDisconnect(data) {
      const roomId = data.documentName;

      // 1. Immediately unregister connection from sync registry and clean up rate limiter & admission reservations.
      // Physical connection capacity must be released synchronously/immediately upon disconnect so stats and capacity reflect reality without waiting on persistence drain.
      syncRegistry.unregisterConnection(roomId, data.socketId);
      rateLimiter.cleanup(data.socketId);
      clearAdmissionReservations(data.socketId, roomId);

      const initialCount = syncRegistry.getActiveConnectionCount(roomId);
      const isRoomEmpty = initialCount === 0;

      // 2. Stop snapshot interval when room is empty
      if (isRoomEmpty) {
        stopSnapshotInterval(roomId);
      }

      // 3. Flush pending updates. If room is now empty, take a consistent final snapshot.
      // If other participants remain, only flush updates without taking a snapshot.
      let flushSuccess = false;
      try {
        await flushRoom(roomId, isRoomEmpty);
        flushSuccess = true;
      } catch (err) {
        rootLogger.error({ roomId, err }, "Failed to flush room on disconnect");
      }

      // 4. Re-check active connection count after the async flush!
      // A participant may have reconnected while flushRoom was executing/awaiting.
      const currentActiveCount = syncRegistry.getActiveConnectionCount(roomId);
      if (currentActiveCount > 0) {
        // Participant reconnected during flush! Restore registration and snapshot timer
        registerLoadedDocument(roomId, data.document);
        if (!hasSnapshotInterval(roomId)) {
          startSnapshotInterval(roomId, data.document);
        }
        return;
      }

      // 5. When room is genuinely still empty and flush succeeded, attempt unload from Hocuspocus memory.
      // If the flush failed (e.g. transient database failure), do NOT unload the document while updates
      // are still queued for retry in memory; the persistence layer will finalize and unload the document
      // once the retry flush completes successfully.
      if (flushSuccess) {
        const hocuspocusInstance =
          (data.instance as unknown as
            | {
                documents?: Map<string, unknown>;
                unloadDocument?: (doc: unknown) => Promise<void>;
              }
            | undefined) ??
          (
            server as unknown as {
              hocuspocus?: {
                documents?: Map<string, unknown>;
                unloadDocument?: (doc: unknown) => Promise<void>;
              };
            }
          ).hocuspocus;

        if (
          hocuspocusInstance &&
          typeof hocuspocusInstance.unloadDocument === "function"
        ) {
          try {
            await hocuspocusInstance.unloadDocument(data.document);
          } catch (unloadErr) {
            rootLogger.warn(
              { roomId, err: unloadErr },
              "Failed to unload document on disconnect"
            );
          }
          const stillHas = hocuspocusInstance.documents?.has(roomId) ?? false;
          if (!stillHas) {
            unregisterLoadedDocument(roomId);
          } else {
            registerLoadedDocument(roomId, data.document);
            if (
              syncRegistry.getActiveConnectionCount(roomId) > 0 &&
              !hasSnapshotInterval(roomId)
            ) {
              startSnapshotInterval(roomId, data.document);
            }
          }
        }
      }
    },
    async onLoadDocument(data) {
      const roomId = data.documentName;
      const socketId = data.socketId;

      documentLoadWaiters.addWaiter(roomId, socketId);

      const cleanupFailedLoad = () => {
        unregisterLoadedDocument(roomId);
        // Retrieve and clear exact socket IDs tracked as waiting for this document load
        const waiters = documentLoadWaiters.clearWaiters(roomId);
        const affectedSockets = new Set<string>([socketId, ...waiters]);

        for (const sock of affectedSockets) {
          // Cancel only this socket's reservation for roomId
          syncRegistry.cancelReservation(sock, roomId);
          const hasActiveConn = !!syncRegistry.getConnection(sock);
          const hasOtherReservation = syncRegistry.getReservation(sock) !== undefined;
          if (!hasActiveConn && !hasOtherReservation) {
            rateLimiter.cleanup(sock);
          }
        }
      };

      try {
        if (isShuttingDown) {
          throw new Error("Server is shutting down");
        }
        const ctx = (data.context ??
          (data as unknown as { connection?: { context?: SyncConnectionContext } })
            .connection?.context) as SyncConnectionContext | undefined;
        if (
          ctx?.reservationToken &&
          !syncRegistry.isReservationValid(roomId, socketId, ctx.reservationToken)
        ) {
          cleanupFailedLoad();
          throw new Error("Reservation expired before document load");
        }
        await loadDocument(roomId, data.document, { readOnly: ctx?.readOnly });
        if (isShuttingDown) {
          throw new Error("Server is shutting down");
        }
        if (
          ctx?.reservationToken &&
          !syncRegistry.isReservationValid(roomId, socketId, ctx.reservationToken)
        ) {
          cleanupFailedLoad();
          throw new Error("Reservation expired or cancelled during document load");
        }
        startSnapshotInterval(roomId, data.document);
        return data.document;
      } catch (err) {
        cleanupFailedLoad();
        throw err;
      }
    },
    async onAwarenessUpdate(data) {
      if (isShuttingDown) {
        return;
      }
      const roomId = data.documentName;
      let actorId: string | undefined;

      if (data.connection) {
        const ctx = data.connection.context as SyncConnectionContext | undefined;
        actorId = ctx?.principal?.id;
        if (!actorId) {
          const connMeta = syncRegistry.getConnection(data.connection.socketId, roomId);
          actorId = connMeta?.memberId;
        }
      }

      if (actorId && mongoose.connection.readyState === 1) {
        try {
          const clientIds = new Set<number>();
          if (Array.isArray(data.added)) {
            for (const id of data.added) {
              if (typeof id === "number") clientIds.add(id);
            }
          }
          if (Array.isArray(data.states)) {
            for (const s of data.states) {
              if (typeof s?.clientId === "number") clientIds.add(s.clientId);
            }
          }

          for (const clientId of clientIds) {
            await clientMapRepo.registerClient(roomId, clientId, actorId);
          }
        } catch {
          // Ignore registration errors during socket closure or db disconnection
        }
      }
    },
    async onStateless(data) {
      const socketId = data.connection?.socketId;
      if (!socketId || typeof socketId !== "string" || !socketId.trim()) {
        return;
      }

      const rawPayload = typeof data.payload === "string" ? data.payload : "";
      const byteLength = Buffer.byteLength(rawPayload, "utf8");
      // Subject every identifiable stateless message to per-connection rate limiting,
      // including oversized, empty, or malformed messages
      const rateCost = Math.max(1, byteLength);
      const rateCheck = rateLimiter.consume(socketId, rateCost);
      if (!rateCheck.allowed) {
        return;
      }

      if (typeof data.payload !== "string" || byteLength === 0 || byteLength > 256) {
        return;
      }

      try {
        const parsed = JSON.parse(data.payload);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return;
        }

        const keys = Object.keys(parsed);
        if (
          keys.length !== 3 ||
          !("type" in parsed) ||
          !("nonce" in parsed) ||
          !("sentAt" in parsed)
        ) {
          return;
        }

        if (
          parsed.type !== "latency_ping" ||
          typeof parsed.nonce !== "string" ||
          parsed.nonce.length === 0 ||
          parsed.nonce.length > 128 ||
          typeof parsed.sentAt !== "number" ||
          !Number.isFinite(parsed.sentAt)
        ) {
          return;
        }

        data.connection.sendStateless(
          JSON.stringify({
            type: "latency_pong",
            nonce: parsed.nonce,
            sentAt: parsed.sentAt,
            serverTime: Date.now(),
          })
        );
      } catch {
        // Ignore non-JSON or malformed stateless messages
      }
    },
    async onChange(data) {
      if (data.transactionOrigin === "server:problem_change") {
        return;
      }
      const connContext = (data.connection?.context ?? data.context) as
        SyncConnectionContext | undefined;
      // Always populate doc_updates.authorId strictly from the authenticated connection context,
      // never trusting client-supplied identifiers (PRD ATTR-1 / Non-negotiable security rule #2)
      const authorId =
        connContext?.principal?.id ||
        (typeof data.socketId === "string" && data.socketId.trim()
          ? data.socketId
          : "anonymous");
      const socketId = data.connection?.socketId ?? data.socketId;
      queueUpdate(data.documentName, authorId, data.update, data.document, socketId);

      // Register Yjs clientIds from update metadata to authenticated actorId (first claim wins)
      if (connContext?.principal?.id && mongoose.connection.readyState === 1) {
        try {
          const meta = Y.parseUpdateMeta(data.update);
          for (const clientId of meta.from.keys()) {
            if (typeof clientId === "number") {
              await clientMapRepo.registerClient(
                data.documentName,
                clientId,
                connContext.principal.id
              );
            }
          }
        } catch (err) {
          // Asynchronous client_map failures should be logged so they are observable
          rootLogger.warn(
            { err, roomId: data.documentName, authorId },
            "Failed to register client_map attribution from onChange update"
          );
        }
      }
    },
    async beforeHandleMessage(data) {
      if (isShuttingDown) {
        data.connection.readOnly = true;
        // Drop any inbound message frames during server shutdown
        return;
      }

      if (data.update.byteLength > 1048576) {
        throw new Error("Update frame size exceeds 1 MB limit");
      }

      // Enforce per-connection message rate and byte throughput limits (flood defense)
      const socketId = data.socketId;
      if (!socketId || typeof socketId !== "string" || !socketId.trim()) {
        rateLimitTerminations++;
        rootLogger.warn(
          {
            roomId: data.documentName,
            socketId,
          },
          "Missing or invalid socket identity in beforeHandleMessage; terminating connection"
        );
        try {
          data.connection?.webSocket?.close(4029, "invalid_socket_identity");
        } catch {
          // ignore already closed
        }
        throw new RateLimitError("invalid_socket_identity");
      }

      const rateCheck = rateLimiter.consume(socketId, data.update.byteLength);
      if (!rateCheck.allowed) {
        rateLimitTerminations++;
        rootLogger.warn(
          {
            socketId,
            roomId: data.documentName,
            reason: rateCheck.reason,
            byteLength: data.update.byteLength,
          },
          "WebSocket message rate/volume limit exceeded; terminating connection"
        );
        try {
          data.connection?.webSocket?.close(4029, rateCheck.reason);
        } catch {
          // ignore already closed
        }
        throw new RateLimitError(rateCheck.reason);
      }

      if (syncRegistry.isRoomReadOnly(data.documentName)) {
        data.connection.readOnly = true;
        return;
      }

      if (data.connection.readOnly) {
        return;
      }

      // Synchronously reserve admission capacity before document mutation is applied
      const admission = tryReserveAdmission(
        data.documentName,
        socketId,
        data.update.byteLength
      );
      if (!admission.allowed) {
        data.connection.readOnly = true;
        return;
      }
    },
    async afterHandleMessage(data) {
      releaseAdmissionReservation(data.documentName, data.socketId);
    },
    async beforeHandleAwareness(data) {
      if (isShuttingDown) {
        if (data.states && typeof data.states.clear === "function") {
          data.states.clear();
        }
        if (data.removedClients && typeof data.removedClients.clear === "function") {
          data.removedClients.clear();
        }
        return;
      }
    },
    async beforeUnloadDocument(data) {
      if (isShuttingDown) {
        return;
      }
      const roomId = data.documentName;
      if (isRoomPersistencePending(roomId)) {
        throw new Error(`Cannot unload document ${roomId}: persistence pending`);
      }
    },
  });

  // Server-initiated SyncStep1 resync when transient backpressure clears so writable
  // clients immediately re-send any edits dropped while backpressure was active,
  // without closing WebSockets (preserving live awareness) or unlocking Viewers.
  syncRegistry.setBackpressureReleasedHook((roomId) => {
    if (isShuttingDown) return;
    const hocuspocusInstance = (
      server as unknown as {
        hocuspocus?: {
          documents?: Map<string, Y.Doc>;
        };
      }
    ).hocuspocus;
    const doc =
      getActiveLoadedDocuments().get(roomId) ??
      hocuspocusInstance?.documents?.get(roomId);
    if (!doc) return;

    const writableConnections = syncRegistry.getWritableConnectionsForRoom(roomId);
    if (writableConnections.length === 0) return;

    const syncStep1Frame = new OutgoingMessage(roomId)
      .createSyncMessage()
      .writeFirstSyncStepFor(
        doc as unknown as Parameters<OutgoingMessage["writeFirstSyncStepFor"]>[0]
      )
      .toUint8Array();

    for (const active of writableConnections) {
      const conn = active.connection as { send?: (payload: Uint8Array) => void };
      if (typeof conn.send === "function") {
        try {
          conn.send(syncStep1Frame);
        } catch {
          // Ignore send failures on closing sockets
        }
      }
    }
  });

  setDocumentFinalizeHook(async (roomId, doc) => {
    const hocuspocusInstance = (
      server as unknown as {
        hocuspocus?: {
          documents?: Map<string, unknown>;
          unloadDocument?: (doc: unknown) => Promise<void>;
        };
      }
    ).hocuspocus;

    if (hocuspocusInstance && typeof hocuspocusInstance.unloadDocument === "function") {
      const docToUnload = doc ?? hocuspocusInstance.documents?.get(roomId);
      if (docToUnload) {
        try {
          await hocuspocusInstance.unloadDocument(docToUnload);
        } catch (unloadErr) {
          rootLogger.warn(
            { roomId, err: unloadErr },
            "Failed to unload document on finalization"
          );
        }
      }
      const stillHas = hocuspocusInstance.documents?.has(roomId) ?? false;
      return !stillHas;
    }
    return true;
  });

  const drainAndShutdown = (opts: ShutdownOptions = {}): Promise<void> => {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      const drainTimeoutMs = opts.drainTimeoutMs ?? 3000;
      const startTime = Date.now();

      // Phase A: Enter shutdown (synchronous state change)
      status = "shutting_down";
      isShuttingDown = true;
      syncRegistry.setShutdown(true);

      // Phase B & C: Lock edits, stop snapshot timers, drain connections
      syncRegistry.setAllRoomsReadOnly();
      stopAllSnapshotIntervals();

      // Close all active connections cleanly with 1001 server_shutting_down
      syncRegistry.closeAllConnections(1001, "server_shutting_down");

      try {
        const crossws = (server as unknown as Record<string, unknown>)["crossws"] as
          { closeAll?: (code: number, data: string, force: boolean) => void } | undefined;
        if (typeof crossws?.closeAll === "function") {
          crossws.closeAll(1001, "server_shutting_down", false);
        }
      } catch {
        // ignore
      }

      // Wait up to drainTimeoutMs for connections to unregister
      while (
        syncRegistry.getActiveConnectionCount() > 0 &&
        Date.now() - startTime < drainTimeoutMs
      ) {
        await new Promise((r) => setTimeout(r, 50));
      }

      // If any connections remain after drain timeout, force-terminate transports
      if (syncRegistry.getActiveConnectionCount() > 0) {
        rootLogger.warn(
          { remaining: syncRegistry.getActiveConnectionCount() },
          "Forcing WebSocket termination after drain timeout"
        );
        try {
          const crossws = (server as unknown as Record<string, unknown>)["crossws"] as
            | { closeAll?: (code: number, data: string, force: boolean) => void }
            | undefined;
          if (typeof crossws?.closeAll === "function") {
            crossws.closeAll(1001, "server_shutting_down", true);
          }
        } catch {
          // ignore
        }
        syncRegistry.forceDestroyAllTransports();
      }

      status = "drained";

      // Phase D: Drain persistence and take consistent final snapshots
      await drainPersistenceAndSnapshot({ takeFinalSnapshots: true });

      // Phase E: Destroy server and reset state
      await server.destroy();
      setDocumentFinalizeHook(null);
      syncRegistry.resetAll();
      rateLimiter.resetAll();
      documentLoadWaiters.resetAll();
      clearAdmissionReservations();
      status = "destroyed";
    })();

    return shutdownPromise;
  };

  const syncInstance: SyncServerInstance = {
    server,
    getStats: (): SyncServerStats => {
      const capacity = syncRegistry.getCapacityStats();
      const persistence = getPendingPersistenceStats();
      const rateLimiterStats = rateLimiter.getStats();

      return {
        status,
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        connections: {
          activeConnections: syncRegistry.getActiveConnectionCount(),
          activeRooms: syncRegistry.getActiveRoomCount(),
          activeDocuments:
            (
              server as unknown as { hocuspocus?: { getDocumentsCount?: () => number } }
            ).hocuspocus?.getDocumentsCount?.() ?? 0,
          pendingReservations: syncRegistry.getPendingReservationCount(),
          upgradeRejections,
          authenticationFailures,
          rateLimitTerminations,
        },
        capacity,
        persistence,
        rateLimiter: {
          ...rateLimiterStats,
          upgradeIpRateLimitRejections: syncUpgradeRateLimiter.getTotalRejections(),
        },
      };
    },
    drainAndShutdown,
    destroy: () => drainAndShutdown(),
    isShuttingDown: () => isShuttingDown,
    recordUpgradeRejection: () => {
      upgradeRejections++;
    },
  };

  activeSyncInstance = syncInstance;
  return syncInstance;
}

/**
 * Attaches the Hocuspocus sync server to an existing Node.js HTTP server.
 * Intercepts upgrade requests on /sync, enforces IP rate limits and allowed origins,
 * and delegates to the crossws adapter with a startup runtime guard.
 */
export function attachSyncServer(
  httpServer: HttpServer,
  syncInstance: SyncServerInstance = createSyncServer()
): SyncServerInstance {
  // Runtime guard: Throws immediately at startup if Hocuspocus internal adapter is missing or renamed
  const crossws = (syncInstance.server as unknown as Record<string, unknown>)[
    "crossws"
  ] as
    | {
        handleUpgrade: (req: IncomingMessage, sock: Duplex, head: Buffer) => void;
      }
    | undefined;

  if (!crossws?.handleUpgrade) {
    throw new Error("Hocuspocus internal crossws adapter not found - check version");
  }

  httpServer.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url || "/", "http://localhost");
    if (url.pathname !== "/sync") {
      // Not a sync endpoint
      return;
    }

    // Reject all new upgrade attempts immediately during server shutdown
    if (syncInstance.isShuttingDown()) {
      syncInstance.recordUpgradeRejection();
      socket.write(
        "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nRetry-After: 30\r\n\r\n"
      );
      socket.destroy();
      return;
    }

    const clientIp = getClientIp(request);

    // 1. IP rate limiter (checks rejected connection attempts)
    if (syncUpgradeRateLimiter.isRateLimited(clientIp)) {
      syncInstance.recordUpgradeRejection();
      socket.write(
        "HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nRetry-After: 60\r\n\r\n"
      );
      socket.destroy();
      return;
    }

    // 2. Strict allowed Origin check
    if (!isAllowedOrigin(request.headers.origin)) {
      syncInstance.recordUpgradeRejection();
      syncUpgradeRateLimiter.recordRejection(clientIp);
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    // Delegate WebSocket upgrade to Hocuspocus crossws adapter
    crossws.handleUpgrade(request, socket, head);
  });

  return syncInstance;
}
