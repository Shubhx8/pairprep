import { EventModel, IEvent } from "../models/events.js";

export class EventRepo {
  public async appendEvent(data: {
    roomId: string;
    userId: string;
    type: string;
    payload?: Record<string, unknown>;
    ts?: Date;
  }): Promise<IEvent> {
    const event = new EventModel({
      roomId: data.roomId,
      userId: data.userId,
      type: data.type,
      payload: data.payload || {},
      ts: data.ts ?? new Date(),
    });

    return event.save();
  }

  public async getEvents(roomId: string, limit?: number): Promise<IEvent[]> {
    const q = EventModel.find({ roomId }).sort({ ts: 1, _id: 1 });
    if (typeof limit === "number" && limit > 0) {
      q.limit(limit);
    }
    return q.exec();
  }

  public async deleteByRoom(roomId: string): Promise<number> {
    const result = await EventModel.deleteMany({ roomId }).exec();
    return result.deletedCount || 0;
  }
}

export const eventRepo = new EventRepo();
