import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  mkdtempSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { InputError } from "../../../../practice/engine.mjs";
export function createUploads(filename: string) {
  const temporary = filename === ":memory:";
  const root = temporary
    ? mkdtempSync(join(tmpdir(), "zhiya-uploads-"))
    : join(dirname(filename), "uploads");
  function directory(child: string) {
    if (!/^[\w-]+$/.test(child)) throw new InputError("孩子编号无效");
    const dir = join(root, child);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (realpathSync(dir) !== join(realpathSync(root), child))
      throw new InputError("目录无效");
    return dir;
  }
  function save(
    child: string,
    image: string,
    kind: "original" | "crop" | "erased" = "original",
  ) {
    const match = /^data:image\/(png|jpeg);base64,([a-zA-Z0-9+/=]+)$/.exec(
      image,
    );
    if (!match) throw new InputError("请选择 PNG 或 JPEG 图片");
    const bytes = Buffer.from(match[2], "base64");
    const file =
      kind +
      "-" +
      createHash("sha256").update(bytes).digest("hex") +
      "." +
      match[1];
    const dir = directory(child);
    const target = join(dir, file);
    if (!existsSync(target)) {
      const temp = join(dir, randomUUID() + ".tmp");
      try {
        writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
        renameSync(temp, target);
      } finally {
        rmSync(temp, { force: true });
      }
    }
    return child + "/" + file;
  }
  function read(child: string, file: string) {
    if (!/^(original|crop|erased)-[a-f0-9]{64}\.(png|jpeg)$/.test(file)) return;
    const path = join(directory(child), file);
    if (
      !existsSync(path) ||
      realpathSync(path) !== join(realpathSync(directory(child)), file)
    )
      return;
    return readFileSync(path);
  }
  return {
    root,
    save,
    read,
    file: (relative: string) => basename(relative),
    close() {
      if (temporary) rmSync(root, { recursive: true, force: true });
    },
  };
}
