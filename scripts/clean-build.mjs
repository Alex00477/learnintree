import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
for (const relative of ["dist", path.join(".next", "standalone")]) {
	const target = path.join(root, relative);
	fs.rmSync(target, { recursive: true, force: true });
	console.log(`[clean-build] removed ${relative}`);
}
