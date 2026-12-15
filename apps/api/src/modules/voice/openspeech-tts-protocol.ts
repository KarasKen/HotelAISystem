/** Volcano OpenSpeech V3 binary framing for Agent Plan TTS WebSocket. */

export enum MsgType {
  FullClientRequest = 0b1,
  AudioOnlyClient = 0b10,
  FullServerResponse = 0b1001,
  AudioOnlyServer = 0b1011,
  Error = 0b1111,
}

export enum MsgTypeFlagBits {
  NoSeq = 0,
  PositiveSeq = 0b1,
  LastNoSeq = 0b10,
  NegativeSeq = 0b11,
  WithEvent = 0b100,
}

export enum EventType {
  None = 0,
  StartConnection = 1,
  FinishConnection = 2,
  ConnectionStarted = 50,
  ConnectionFailed = 51,
  ConnectionFinished = 52,
  StartSession = 100,
  CancelSession = 101,
  FinishSession = 102,
  SessionStarted = 150,
  SessionCanceled = 151,
  SessionFinished = 152,
  SessionFailed = 153,
  TaskRequest = 200,
  TTSSentenceStart = 350,
  TTSSentenceEnd = 351,
  TTSResponse = 352,
}

export class TtsMessage {
  version = 1;
  headerSize = 1;
  type: MsgType = MsgType.FullClientRequest;
  flag: MsgTypeFlagBits = MsgTypeFlagBits.NoSeq;
  serialization = 0b1; // JSON
  compression = 0;
  event: EventType = EventType.None;
  sessionId = "";
  connectId = "";
  sequence = 0;
  errorCode = 0;
  payload: Buffer = Buffer.alloc(0);

  static fromBytes(data: Buffer): TtsMessage {
    if (data.length < 3) throw new Error("TTS frame too short");
    const msg = new TtsMessage();
    msg.type = (data[1]! >> 4) as MsgType;
    msg.flag = (data[1]! & 0x0f) as MsgTypeFlagBits;
    msg.unmarshal(data);
    return msg;
  }

  marshal(): Buffer {
    const chunks: Buffer[] = [];
    const header = Buffer.from([
      (this.version << 4) | this.headerSize,
      (this.type << 4) | this.flag,
      (this.serialization << 4) | this.compression,
      0,
    ]);
    const headerBytes = 4 * this.headerSize;
    chunks.push(header.subarray(0, Math.min(header.length, headerBytes)));
    if (headerBytes > header.length) {
      chunks.push(Buffer.alloc(headerBytes - header.length));
    }

    if (this.flag === MsgTypeFlagBits.WithEvent) {
      const eventBuf = Buffer.alloc(4);
      eventBuf.writeInt32BE(this.event, 0);
      chunks.push(eventBuf);
      if (
        this.event !== EventType.StartConnection &&
        this.event !== EventType.FinishConnection &&
        this.event !== EventType.ConnectionStarted &&
        this.event !== EventType.ConnectionFailed
      ) {
        const sid = Buffer.from(this.sessionId, "utf8");
        const sidLen = Buffer.alloc(4);
        sidLen.writeUInt32BE(sid.length, 0);
        chunks.push(sidLen, sid);
      }
    }

    if (
      this.flag === MsgTypeFlagBits.PositiveSeq ||
      this.flag === MsgTypeFlagBits.NegativeSeq
    ) {
      const seq = Buffer.alloc(4);
      seq.writeInt32BE(this.sequence, 0);
      chunks.push(seq);
    }

    if (this.type === MsgType.Error) {
      const code = Buffer.alloc(4);
      code.writeUInt32BE(this.errorCode, 0);
      chunks.push(code);
    }

    const payloadLen = Buffer.alloc(4);
    payloadLen.writeUInt32BE(this.payload.length, 0);
    chunks.push(payloadLen, this.payload);
    return Buffer.concat(chunks);
  }

  private unmarshal(data: Buffer) {
    let offset = 0;
    const versionAndHeader = data[offset++]!;
    this.version = versionAndHeader >> 4;
    this.headerSize = versionAndHeader & 0x0f;
    offset += 1; // type/flag already read
    const serComp = data[offset++]!;
    this.serialization = serComp >> 4;
    this.compression = serComp & 0x0f;
    const headerBytes = 4 * this.headerSize;
    if (headerBytes > 3) offset = headerBytes;

    if (
      this.flag === MsgTypeFlagBits.PositiveSeq ||
      this.flag === MsgTypeFlagBits.NegativeSeq
    ) {
      this.sequence = data.readInt32BE(offset);
      offset += 4;
    }
    if (this.type === MsgType.Error) {
      this.errorCode = data.readUInt32BE(offset);
      offset += 4;
    }
    if (this.flag === MsgTypeFlagBits.WithEvent) {
      this.event = data.readInt32BE(offset) as EventType;
      offset += 4;
      if (
        this.event !== EventType.StartConnection &&
        this.event !== EventType.FinishConnection &&
        this.event !== EventType.ConnectionStarted &&
        this.event !== EventType.ConnectionFailed &&
        this.event !== EventType.ConnectionFinished
      ) {
        const sidLen = data.readUInt32BE(offset);
        offset += 4;
        if (sidLen > 0) {
          this.sessionId = data.subarray(offset, offset + sidLen).toString("utf8");
          offset += sidLen;
        }
      }
      if (
        this.event === EventType.ConnectionStarted ||
        this.event === EventType.ConnectionFailed ||
        this.event === EventType.ConnectionFinished
      ) {
        if (offset + 4 <= data.length) {
          const cidLen = data.readUInt32BE(offset);
          offset += 4;
          if (cidLen > 0 && offset + cidLen <= data.length) {
            this.connectId = data.subarray(offset, offset + cidLen).toString("utf8");
            offset += cidLen;
          }
        }
      }
    }
    if (offset + 4 <= data.length) {
      const payloadSize = data.readUInt32BE(offset);
      offset += 4;
      this.payload = data.subarray(offset, offset + payloadSize);
    }
  }
}

export function ttsStartConnection(): Buffer {
  const msg = new TtsMessage();
  msg.type = MsgType.FullClientRequest;
  msg.flag = MsgTypeFlagBits.WithEvent;
  msg.event = EventType.StartConnection;
  msg.payload = Buffer.from("{}");
  return msg.marshal();
}

export function ttsFinishConnection(): Buffer {
  const msg = new TtsMessage();
  msg.type = MsgType.FullClientRequest;
  msg.flag = MsgTypeFlagBits.WithEvent;
  msg.event = EventType.FinishConnection;
  msg.payload = Buffer.from("{}");
  return msg.marshal();
}

export function ttsStartSession(sessionId: string, payload: object): Buffer {
  const msg = new TtsMessage();
  msg.type = MsgType.FullClientRequest;
  msg.flag = MsgTypeFlagBits.WithEvent;
  msg.event = EventType.StartSession;
  msg.sessionId = sessionId;
  msg.payload = Buffer.from(JSON.stringify(payload));
  return msg.marshal();
}

export function ttsFinishSession(sessionId: string): Buffer {
  const msg = new TtsMessage();
  msg.type = MsgType.FullClientRequest;
  msg.flag = MsgTypeFlagBits.WithEvent;
  msg.event = EventType.FinishSession;
  msg.sessionId = sessionId;
  msg.payload = Buffer.from("{}");
  return msg.marshal();
}

export function ttsTaskRequest(sessionId: string, payload: object): Buffer {
  const msg = new TtsMessage();
  msg.type = MsgType.FullClientRequest;
  msg.flag = MsgTypeFlagBits.WithEvent;
  msg.event = EventType.TaskRequest;
  msg.sessionId = sessionId;
  msg.payload = Buffer.from(JSON.stringify(payload));
  return msg.marshal();
}

export function ttsFullClientRequest(payload: object): Buffer {
  const msg = new TtsMessage();
  msg.type = MsgType.FullClientRequest;
  msg.flag = MsgTypeFlagBits.NoSeq;
  msg.payload = Buffer.from(JSON.stringify(payload));
  return msg.marshal();
}
