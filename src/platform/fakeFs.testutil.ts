// 테스트용 메모리 폴더 핸들
export type Node = Dir | Uint8Array | string;
export interface Dir {
  kind: 'dir';
  children: Map<string, Node>;
}

export const writeState = { fail: false, aborted: 0 };

// 파일마다 마지막으로 바뀐 때(가짜 시계). 핸들로 쓰거나 touch로 바꾸면 늘어난다.
const mtimes = new WeakMap<Dir, Map<string, number>>();
let clock = 1000;

function stampOf(d: Dir, name: string): number {
  return mtimes.get(d)?.get(name) ?? 0;
}

function bump(d: Dir, name: string): void {
  let m = mtimes.get(d);
  if (!m) mtimes.set(d, (m = new Map()));
  m.set(name, ++clock);
}

/** 다른 프로그램이 파일을 고친 것처럼 내용을 바꾸고 바뀐 때를 늘린다. */
export function touch(d: Dir, name: string, content: Node): void {
  d.children.set(name, content);
  bump(d, name);
}

export function dir(entries: Record<string, Node> = {}): Dir {
  return { kind: 'dir', children: new Map(Object.entries(entries)) };
}

function notFound(name: string): Error {
  const e = new Error(`not found: ${name}`);
  e.name = 'NotFoundError';
  return e;
}

// 메모리 폴더 핸들 흉내
export function handle(d: Dir, extra: Record<string, unknown> = {}): FileSystemDirectoryHandle {
  const h = {
    kind: 'directory',
    name: 'fake',
    async *values() {
      for (const [name, n] of d.children) {
        yield typeof n === 'object' && 'kind' in n
          ? { kind: 'directory', name }
          : { kind: 'file', name };
      }
    },
    async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
      let n = d.children.get(name);
      if (n === undefined) {
        if (!opts?.create) throw notFound(name);
        n = dir();
        d.children.set(name, n);
      }
      if (typeof n !== 'object' || !('kind' in n)) throw new Error('not dir');
      return handle(n);
    },
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      const n = d.children.get(name);
      if (n === undefined && !opts?.create) throw notFound(name);
      return {
        kind: 'file',
        name,
        async getFile() {
          const cur = d.children.get(name);
          const bytes = typeof cur === 'string' ? new TextEncoder().encode(cur) : (cur as Uint8Array);
          return {
            lastModified: stampOf(d, name),
            size: bytes.byteLength,
            slice(start: number, end: number) {
              const part = bytes.slice(start, end);
              return { async arrayBuffer() { return part.buffer; } };
            },
            async arrayBuffer() {
              return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            },
            async text() {
              // BOM을 지우지 않는다(브라우저가 지워 주더라도 코드가 스스로 처리하는지 시험하려고).
              return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
            },
          };
        },
        async createWritable() {
          let buf = '';
          return {
            async write(t: string) {
              if (writeState.fail) throw new Error('디스크 가득');
              buf += t;
            },
            async abort() {
              writeState.aborted++;
            },
            async close() {
              d.children.set(name, buf);
              bump(d, name);
            },
          };
        },
      };
    },
    ...extra,
  };
  return h as unknown as FileSystemDirectoryHandle;
}
