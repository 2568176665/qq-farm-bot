export {};

/**
 * 极简 protobuf 编解码：pcmgr 与 qbbrowser 的原生协议只用到 varint 与 length-delimited 字段，
 * 这里只实现这两种 wire type，遇到其它 wire type 直接报错，避免静默错位。
 */

export interface ProtoField {
    field: number;
    wire: number;
    n?: bigint;
    b?: Buffer;
}

export function encodeVarint(input: number | bigint): Buffer {
    let value = typeof input === 'bigint' ? input : BigInt(Math.trunc(input));
    if (value < 0n) throw new Error('varint must be non-negative');
    const bytes: number[] = [];
    do {
        let byte = Number(value & 0x7fn);
        value >>= 7n;
        if (value > 0n) byte |= 0x80;
        bytes.push(byte);
    } while (value > 0n);
    return Buffer.from(bytes);
}

export function fieldVarint(field: number, value: number | bigint): Buffer {
    return Buffer.concat([encodeVarint((field << 3) | 0), encodeVarint(value)]);
}

export function fieldBytes(field: number, value: Buffer | string): Buffer {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
    return Buffer.concat([encodeVarint((field << 3) | 2), encodeVarint(body.length), body]);
}

export function decodeVarint(buf: Buffer, offset: number): { value: bigint; next: number } {
    let result = 0n;
    let shift = 0n;
    let at = offset;
    while (at < buf.length) {
        const byte = buf[at++];
        result |= BigInt(byte & 0x7f) << shift;
        if (!(byte & 0x80)) return { value: result, next: at };
        shift += 7n;
        if (shift > 63n) break;
    }
    throw new Error('truncated varint');
}

export function decodeField(buf: Buffer, offset: number): ProtoField & { next: number } {
    const tag = decodeVarint(buf, offset);
    const field = Number(tag.value >> 3n);
    const wire = Number(tag.value & 7n);
    if (field <= 0) throw new Error('invalid protobuf tag');
    let at = tag.next;
    if (wire === 0) {
        const value = decodeVarint(buf, at);
        return { field, wire, n: value.value, next: value.next };
    }
    if (wire === 2) {
        const length = decodeVarint(buf, at);
        at = length.next;
        const size = Number(length.value);
        if (!Number.isSafeInteger(size) || size < 0 || at + size > buf.length) throw new Error('truncated protobuf bytes');
        return { field, wire, b: buf.subarray(at, at + size), next: at + size };
    }
    throw new Error(`unsupported protobuf wire type ${wire}`);
}
