import { registerHooks } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Node's test runner does not use Next's static-image loader. Preserve the
// imported image's shape so shared UI modules can be tested without a bundler.
registerHooks({
	load(url, context, nextLoad) {
		if (url.startsWith("file:") && /\.png$/i.test(new URL(url).pathname)) {
			const file = fileURLToPath(url), header = fs.readFileSync(file);
			const image = { src: "/test-assets/" + path.basename(file), width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
			return { format: "module", source: "export default " + JSON.stringify(image), shortCircuit: true };
		}
		return nextLoad(url, context);
	},
});
