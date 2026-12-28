import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { Socket } from "socket.io-client";
import {
  FOLLOW_OFFLINE_GRACE_MS,
  FollowClientEventName,
  buildDisplayNameLabels,
} from "@pairprep/shared/follow";
import { useRoomFollow } from "../useRoomFollow.js";

function createFakeSocket() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const emit = vi.fn(
    (
      _event: string,
      _payload: unknown,
      ack?: (res: { ok: boolean; data?: unknown }) => void
    ) => {
      if (ack) ack({ ok: true, data: { active: true } });
    }
  );
  const socket = {
    connected: true,
    emit,
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(cb);
    }),
    off: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      listeners.get(event)?.delete(cb);
    }),
  };
  return {
    socket: socket as unknown as Socket,
    emit,
    fire: (event: string, payload: unknown) => {
      listeners.get(event)?.forEach((cb) => cb(payload));
    },
  };
}

describe("T22d buildDisplayNameLabels", () => {
  it("appends #1/#2 deterministically by memberId ONLY on collisions", () => {
    const labels = buildDisplayNameLabels([
      { memberId: "m-bob", displayName: "Bob" },
      { memberId: "m-alice-2", displayName: "Alice" },
      { memberId: "m-alice-1", displayName: "Alice" },
    ]);
    expect(labels.get("m-bob")).toBe("Bob");
    expect(labels.get("m-alice-1")).toBe("Alice #1");
    expect(labels.get("m-alice-2")).toBe("Alice #2");
  });
});

describe("T22d useRoomFollow reload grace window & immediate leave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps follow alive across target reload within 4s grace and re-emits follow:start to restore FM-3", () => {
    const fake = createFakeSocket();
    const socketRef = { current: fake.socket };
    const { result } = renderHook(() =>
      useRoomFollow({
        socketRef,
        connectionStatus: "connected",
        roomId: "room-1",
        members: [{ memberId: "target-1", displayName: "Alice" }],
      })
    );

    act(() => {
      result.current.startFollow("target-1", "Alice");
    });
    expect(result.current.followingTarget?.memberId).toBe("target-1");
    fake.emit.mockClear();

    // Target tab reloads -> brief offline then online after 1200ms
    act(() => {
      fake.fire("presence:status", {
        roomId: "room-1",
        memberId: "target-1",
        isOnline: false,
      });
    });
    act(() => {
      vi.advanceTimersByTime(1200);
    });
    // Still following during grace period
    expect(result.current.followingTarget?.memberId).toBe("target-1");
    expect(result.current.followNotice).toBeNull();

    // Target reconnects within 4s -> cancels grace timer and re-emits follow:start
    act(() => {
      fake.fire("presence:status", {
        roomId: "room-1",
        memberId: "target-1",
        isOnline: true,
      });
    });
    expect(fake.emit).toHaveBeenCalledWith(
      FollowClientEventName.START,
      { roomId: "room-1", targetMemberId: "target-1" },
      expect.any(Function)
    );

    // Past 4s total, still following!
    act(() => {
      vi.advanceTimersByTime(FOLLOW_OFFLINE_GRACE_MS + 500);
    });
    expect(result.current.followingTarget?.memberId).toBe("target-1");
  });

  it("exits cleanly after 4s grace expires when target stays offline", () => {
    const fake = createFakeSocket();
    const socketRef = { current: fake.socket };
    const { result } = renderHook(() =>
      useRoomFollow({
        socketRef,
        connectionStatus: "connected",
        roomId: "room-1",
        members: [{ memberId: "target-1", displayName: "Alice" }],
      })
    );

    act(() => {
      result.current.startFollow("target-1", "Alice");
      fake.fire("presence:status", {
        roomId: "room-1",
        memberId: "target-1",
        isOnline: false,
      });
    });

    act(() => {
      vi.advanceTimersByTime(FOLLOW_OFFLINE_GRACE_MS - 100);
    });
    expect(result.current.followingTarget?.memberId).toBe("target-1");

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current.followingTarget).toBeNull();
    expect(result.current.followNotice).toBe("Alice went offline");
  });

  it("exits immediately with zero grace delay on explicit room:member_left", () => {
    const fake = createFakeSocket();
    const socketRef = { current: fake.socket };
    const { result } = renderHook(() =>
      useRoomFollow({
        socketRef,
        connectionStatus: "connected",
        roomId: "room-1",
        members: [
          { memberId: "target-1", displayName: "Alice" },
          { memberId: "target-2", displayName: "Alice" },
        ],
      })
    );

    act(() => {
      result.current.startFollow("target-1", "Alice");
      fake.fire("room:member_left", {
        roomId: "room-1",
        memberId: "target-1",
        reason: "kicked",
      });
    });

    expect(result.current.followingTarget).toBeNull();
    expect(result.current.followNotice).toBe("Alice #1 went offline");
  });
});
