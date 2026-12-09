export interface PbField {
  field: number;
  wireType: number;
  varint?: bigint;
  bytes?: Uint8Array;
}

export function decodeWire(buf: Uint8Array): PbField[] {
  const fields: PbField[] = [];
  let i = 0;
  const len = buf.length;

  const readVarint = (): bigint | null => {
    let result = 0n;
    let shift = 0n;
    while (i < len) {
      const b = buf[i++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
      if (shift > 70n) return null;
    }
    return null;
  };

  while (i < len) {
    const tag = readVarint();
    if (tag === null) break;
    const field = Number(tag >> 3n);
    const wireType = Number(tag & 7n);
    if (field <= 0) break;

    if (wireType === 0) {
      const v = readVarint();
      if (v === null) break;
      fields.push({ field, wireType, varint: v });
    } else if (wireType === 1) {
      if (i + 8 > len) break;
      i += 8;
      fields.push({ field, wireType });
    } else if (wireType === 2) {
      const subLen = readVarint();
      if (subLen === null) break;
      const n = Number(subLen);
      if (n < 0 || i + n > len) break;
      const slice = buf.subarray(i, i + n);
      i += n;
      fields.push({ field, wireType, bytes: slice });
    } else if (wireType === 5) {
      if (i + 4 > len) break;
      i += 4;
      fields.push({ field, wireType });
    } else {
      break;
    }
  }
  return fields;
}

const decoder = new TextDecoder('utf-8', { fatal: false });

export function bytesToAscii(b?: Uint8Array): string {
  if (!b) return '';
  return decoder.decode(b);
}

export interface ParsedGenMeta {
  modelId: string;
  modelDisplay: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  requestId: string | null;
  lastStepIndex: number | null;
}

/**
 * 解析 Antigravity conversations/*.db 中 gen_metadata.data 的 Protobuf 数值元数据
 * 仅提取 Token 数量、模型标识、请求 ID 与步骤号，绝不读取任何对话正文
 */
export function parseGenMetadata(blob: Uint8Array): ParsedGenMeta | null {
  const top = decodeWire(blob);
  const mainMsg = top.find((f) => f.field === 1 && f.bytes);
  if (!mainMsg?.bytes) return null;

  const inner = decodeWire(mainMsg.bytes);
  let modelId = '';
  let modelDisplay = '';
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let outputTokens = 0;
  let thinkingTokens = 0;
  let requestId: string | null = null;
  let lastStepIndex: number | null = null;

  for (const f of inner) {
    if (f.field === 4 && f.bytes) {
      const usage = decodeWire(f.bytes);
      for (const u of usage) {
        if (u.varint === undefined) continue;
        const val = Number(u.varint);
        if (!Number.isFinite(val) || val < 0 || val > 1e10) continue;
        if (u.field === 2) inputTokens = val;
        else if (u.field === 3) outputTokens = val;
        else if (u.field === 5) cacheReadTokens = val;
        else if (u.field === 9) thinkingTokens = val;
        else if (u.field === 14) cacheWriteTokens = val;
      }
    } else if (f.field === 19 && f.bytes) {
      modelId = bytesToAscii(f.bytes).trim();
    } else if (f.field === 21 && f.bytes) {
      modelDisplay = bytesToAscii(f.bytes).trim();
    } else if (f.field === 20 && f.bytes) {
      const kv = decodeWire(f.bytes);
      const k = bytesToAscii(kv.find((x) => x.field === 1 && x.bytes)?.bytes);
      const v = bytesToAscii(kv.find((x) => x.field === 2 && x.bytes)?.bytes);
      if (k === 'request_id' && v) requestId = v;
      if (k === 'last_step_index' && v) {
        const parsed = parseInt(v, 10);
        if (Number.isFinite(parsed)) lastStepIndex = parsed;
      }
    }
  }

  if (inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens <= 0) {
    return null;
  }
  return {
    modelId: modelId || 'unknown',
    modelDisplay: modelDisplay || modelId || 'Unknown',
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    thinkingTokens,
    requestId,
    lastStepIndex,
  };
}

function decodeWireStrict(buf: Uint8Array): PbField[] | null {
  const fields: PbField[] = [];
  let i = 0;
  const len = buf.length;

  const readVarint = (): bigint | null => {
    let result = 0n;
    let shift = 0n;
    while (i < len) {
      const b = buf[i++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
      if (shift > 70n) return null;
    }
    return null;
  };

  while (i < len) {
    const tag = readVarint();
    if (tag === null) return null;
    const field = Number(tag >> 3n);
    const wireType = Number(tag & 7n);
    if (field <= 0 || field > 536870911) return null;

    if (wireType === 0) {
      const v = readVarint();
      if (v === null) return null;
      fields.push({ field, wireType, varint: v });
    } else if (wireType === 1) {
      if (i + 8 > len) return null;
      i += 8;
      fields.push({ field, wireType });
    } else if (wireType === 2) {
      const subLen = readVarint();
      if (subLen === null) return null;
      const n = Number(subLen);
      if (n < 0 || i + n > len) return null;
      fields.push({ field, wireType, bytes: buf.subarray(i, i + n) });
      i += n;
    } else if (wireType === 5) {
      if (i + 4 > len) return null;
      i += 4;
      fields.push({ field, wireType });
    } else {
      return null;
    }
  }
  return i === len ? fields : null;
}

/** 从 steps.metadata 的 Protobuf 结构中递归提取合法的 google.protobuf.Timestamp（秒级） */
export function extractTimestampMsFromBlob(blob: Uint8Array | null | undefined): number | null {
  if (!blob || blob.length === 0) return null;
  const minSec = 1577836800n; // 2020-01-01T00:00:00Z
  const maxSec = BigInt(Math.floor(Date.now() / 1000) + 3600);
  let bestSec = 0;

  const visit = (bytes: Uint8Array, depth: number): void => {
    if (depth > 5 || bytes.length < 2) return;
    const fields = decodeWireStrict(bytes);
    if (!fields || fields.length === 0) return;

    if (fields.length <= 2) {
      let sec: bigint | null = null;
      let validTs = true;
      for (const f of fields) {
        if (f.field === 1 && f.wireType === 0 && f.varint !== undefined) {
          sec = f.varint;
        } else if (f.field === 2 && f.wireType === 0 && f.varint !== undefined) {
          if (f.varint < 0n || f.varint >= 1_000_000_000n) validTs = false;
        } else {
          validTs = false;
        }
      }
      if (validTs && sec !== null && sec >= minSec && sec <= maxSec) {
        const s = Number(sec);
        if (s > bestSec) bestSec = s;
        return;
      }
    }

    for (const f of fields) {
      if (f.wireType === 2 && f.bytes && f.bytes.length >= 2) {
        visit(f.bytes, depth + 1);
      }
    }
  };

  visit(blob, 0);
  return bestSec > 0 ? bestSec * 1000 : null;
}
