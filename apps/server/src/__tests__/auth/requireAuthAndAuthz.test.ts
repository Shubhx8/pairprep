import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { requireAuth } from "../../middleware/requireAuth.js";
import {
  requireMember,
  requireRole,
  requireOpenRoom,
} from "../../middleware/authorization.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import type { IRoom } from "../../models/rooms.js";
import type { IRoomMember } from "../../models/room_members.js";
import type { IUser } from "../../models/users.js";

function makeRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: { "X-Request-Id": "req-test-id" } as Record<string, string>,
    getHeader(name: string) {
      return this.headers[name];
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as Response & { statusCode: number; body: unknown };
}

describe("T28b requireAuth & room authorization middleware edge branches", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("requireAuth: destroys session and returns 401 for disabled user; calls next() for active user", async () => {
    const destroy = vi.fn((cb: () => void) => cb());
    const disabledReq = {
      user: { id: "u1", disabled: true } as IUser,
      session: { destroy },
    } as unknown as Request;
    const disabledRes = makeRes();
    const next1 = vi.fn() as unknown as NextFunction;

    await requireAuth(disabledReq, disabledRes, next1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(disabledRes.statusCode).toBe(401);
    expect((disabledRes.body as { error: { code: string } }).error.code).toBe(
      "UNAUTHORIZED"
    );
    expect(next1).not.toHaveBeenCalled();

    const activeReq = {
      user: { id: "u2", disabled: false } as IUser,
      session: { destroy: vi.fn() },
    } as unknown as Request;
    const activeRes = makeRes();
    const next2 = vi.fn() as unknown as NextFunction;

    await requireAuth(activeReq, activeRes, next2);
    expect(next2).toHaveBeenCalledTimes(1);
  });

  it("requireMember: covers missing slug (404), missing room (404), unauthenticated (401), non-member (403), and member pass-through", async () => {
    const next = vi.fn() as unknown as NextFunction;

    const noSlugRes = makeRes();
    await requireMember(
      { params: {}, headers: {} } as unknown as Request,
      noSlugRes,
      next
    );
    expect(noSlugRes.statusCode).toBe(404);

    vi.spyOn(roomRepo, "findBySlug").mockResolvedValueOnce(null);
    const missingRoomRes = makeRes();
    await requireMember(
      { params: { slug: "nope" }, headers: {} } as unknown as Request,
      missingRoomRes,
      next
    );
    expect(missingRoomRes.statusCode).toBe(404);

    const fakeRoom = { id: "r1", status: "open" } as IRoom;
    vi.spyOn(roomRepo, "findBySlug").mockResolvedValue(fakeRoom);

    const unauthRes = makeRes();
    await requireMember(
      { params: { slug: "abc" }, headers: {} } as unknown as Request,
      unauthRes,
      next
    );
    expect(unauthRes.statusCode).toBe(401);

    vi.spyOn(roomMemberRepo, "findMember").mockResolvedValueOnce(null);
    const nonMemberRes = makeRes();
    await requireMember(
      {
        params: { slug: "abc" },
        headers: {},
        principal: { type: "user", id: "u9", displayName: "Outsider" },
      } as unknown as Request,
      nonMemberRes,
      next
    );
    expect(nonMemberRes.statusCode).toBe(403);

    const memberDoc = { id: "m1", role: "editor" } as IRoomMember;
    vi.spyOn(roomMemberRepo, "findMember").mockResolvedValueOnce(memberDoc);
    const okReq = {
      params: { slug: "abc" },
      headers: {},
      principal: { type: "user", id: "u1", displayName: "Member" },
    } as unknown as Request;
    const okRes = makeRes();
    await requireMember(okReq, okRes, next);
    expect(okReq.roomMember).toBe(memberDoc);
    expect(next).toHaveBeenCalledTimes(1);

    vi.spyOn(roomRepo, "findBySlug").mockRejectedValueOnce(new Error("db boom"));
    const errNext = vi.fn() as unknown as NextFunction;
    await requireMember(
      { params: { slug: "abc" }, headers: {} } as unknown as Request,
      makeRes(),
      errNext
    );
    expect(errNext).toHaveBeenCalledWith(expect.any(Error));
  });

  it("requireRole & requireOpenRoom: cover missing member (403), disallowed role (403), deleted room (404), closed room (409), and open pass-through", () => {
    const ownerOnly = requireRole(["owner"]);

    const noMemberRes = makeRes();
    const next1 = vi.fn() as unknown as NextFunction;
    ownerOnly({ headers: {} } as unknown as Request, noMemberRes, next1);
    expect(noMemberRes.statusCode).toBe(403);
    expect(next1).not.toHaveBeenCalled();

    const wrongRoleRes = makeRes();
    ownerOnly(
      {
        headers: {},
        roomMember: { role: "viewer" } as IRoomMember,
      } as unknown as Request,
      wrongRoleRes,
      next1
    );
    expect(wrongRoleRes.statusCode).toBe(403);

    const deletedRes = makeRes();
    requireOpenRoom(
      { headers: {}, room: { status: "deleted" } as IRoom } as unknown as Request,
      deletedRes,
      next1
    );
    expect(deletedRes.statusCode).toBe(404);

    const missingRoomRes = makeRes();
    requireOpenRoom({ headers: {} } as unknown as Request, missingRoomRes, next1);
    expect(missingRoomRes.statusCode).toBe(404);

    const archivedRes = makeRes();
    requireOpenRoom(
      { headers: {}, room: { status: "archived" } as IRoom } as unknown as Request,
      archivedRes,
      next1
    );
    expect(archivedRes.statusCode).toBe(409);

    const openRes = makeRes();
    const okNext = vi.fn() as unknown as NextFunction;
    requireOpenRoom(
      { headers: {}, room: { status: "open" } as IRoom } as unknown as Request,
      openRes,
      okNext
    );
    expect(okNext).toHaveBeenCalledTimes(1);
  });
});
