/**
 * Binary reader/writer compatible with .NET BinaryReader/BinaryWriter (little-endian + 7-bit encoded UTF-8 strings).
 */
export class BinaryWriter {
  private chunks: Uint8Array[] = [];
  private totalLength = 0;

  private push(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.totalLength += bytes.length;
  }

  public writeBool(v: boolean): void {
    this.push(new Uint8Array([v ? 1 : 0]));
  }

  public writeByte(v: number): void {
    this.push(new Uint8Array([v & 0xff]));
  }

  public writeInt32(v: number): void {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setInt32(0, v, true);
    this.push(new Uint8Array(buf));
  }

  public writeFloat32(v: number): void {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, v, true);
    this.push(new Uint8Array(buf));
  }

  public writeString(str: string): void {
    const encoded = new TextEncoder().encode(str);
    let len = encoded.length;
    const prefix: number[] = [];
    while (len >= 0x80) {
      prefix.push((len & 0x7f) | 0x80);
      len >>>= 7;
    }
    prefix.push(len);
    this.push(new Uint8Array(prefix));
    this.push(encoded);
  }

  public toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.totalLength);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

export class BinaryReader {
  private view: DataView;
  private bytes: Uint8Array;
  private offset = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    this.bytes = new Uint8Array(buffer);
  }

  public readBool(): boolean {
    return this.bytes[this.offset++] !== 0;
  }

  public readByte(): number {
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
      const b = this.bytes[this.offset++];
      len |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return new TextDecoder().decode(slice);
  }
}
