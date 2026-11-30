/**
 * Binary reader/writer compatible with .NET BinaryReader/BinaryWriter (little-endian + 7-bit encoded UTF-8 strings).
 */
export class BinaryWriter {
  private static readonly textEncoder = new TextEncoder();
  private buffer: ArrayBuffer;
  private bytes: Uint8Array;
  private view: DataView;
  private offset = 0;

  constructor(initialCapacity = 65536) {
    const cap = Math.max(256, initialCapacity);
    this.buffer = new ArrayBuffer(cap);
    this.bytes = new Uint8Array(this.buffer);
    this.view = new DataView(this.buffer);
  }

  private ensureCapacity(extra: number): void {
    const required = this.offset + extra;
    if (required <= this.bytes.length) return;
    let newCapacity = Math.max(256, this.bytes.length * 2);
    while (newCapacity < required) newCapacity *= 2;
    const nextBuffer = new ArrayBuffer(newCapacity);
    const nextBytes = new Uint8Array(nextBuffer);
    nextBytes.set(this.bytes.subarray(0, this.offset));
    this.buffer = nextBuffer;
    this.bytes = nextBytes;
    this.view = new DataView(nextBuffer);
  }

  public writeBool(v: boolean): void {
    this.ensureCapacity(1);
    this.bytes[this.offset++] = v ? 1 : 0;
  }

  public writeByte(v: number): void {
    this.ensureCapacity(1);
    this.bytes[this.offset++] = v & 0xff;
  }

  public writeInt32(v: number): void {
    this.ensureCapacity(4);
    this.view.setInt32(this.offset, v, true);
    this.offset += 4;
  }

  public writeFloat32(v: number): void {
    this.ensureCapacity(4);
    this.view.setFloat32(this.offset, v, true);
    this.offset += 4;
  }

  public writeString(str: string): void {
    const encoded = BinaryWriter.textEncoder.encode(str);
    let len = encoded.length;
    this.ensureCapacity(5 + len);
    while (len >= 0x80) {
      this.bytes[this.offset++] = (len & 0x7f) | 0x80;
      len >>>= 7;
    }
    this.bytes[this.offset++] = len;
    this.bytes.set(encoded, this.offset);
    this.offset += encoded.length;
  }

  public toUint8Array(): Uint8Array {
    return this.bytes.slice(0, this.offset);
  }
}

export class BinaryReader {
  private static readonly textDecoder = new TextDecoder();
  private view: DataView;
  private bytes: Uint8Array;
  private offset = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    this.bytes = new Uint8Array(buffer);
  }

  public readBool(): boolean {
    return this.readByte() !== 0;
  }

  public readByte(): number {
    if (this.offset >= this.bytes.length) {
      throw new RangeError('Unexpected end of binary stream');
    }
    return this.bytes[this.offset++];
  }

  public readInt32(): number {
    const v = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return v;
  }

  public readFloat32(): number {
    const v = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return v;
  }

  public readString(): string {
    let len = 0;
    let shift = 0;
    while (true) {
      if (shift >= 35) {
        throw new RangeError('Invalid 7-bit encoded string length');
      }
      const b = this.readByte();
      len |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    if (len < 0 || this.offset + len > this.bytes.length) {
      throw new RangeError('Unexpected end of binary stream while reading string');
    }
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return BinaryReader.textDecoder.decode(slice);
  }
}
