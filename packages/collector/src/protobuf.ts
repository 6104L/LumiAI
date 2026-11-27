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

/** 从 steps.metadata 二进制中提取合理的 Unix 秒级时间戳（2023~2035 区间） */
export function extractTimestampMsFromBlob(blob: Uint8Array | null | undefined): number | null {
  if (!blob || blob.length === 0) return null;
  let bestSec = 0;
  for (let i = 0; i < blob.length; i++) {
    let val = 0n;
    let shift = 0n;
    let j = i;
    while (j < blob.length && shift < 64n) {
      const b = blob[j++];
      val |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7n;
    }
    if (val >= 1700000000n && val <= 2050000000n) {
      const sec = Number(val);
      if (sec > bestSec) bestSec = sec;
    }
  }
  return bestSec > 0 ? bestSec * 1000 : null;
}
