// Generate browser and desktop icons from pictures/logo.png.
//
// The app UI imports the original PNG so its transparent background follows
// the active theme. Standalone icons use a white canvas for contrast.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const logo = readFileSync(path.join(root, "pictures", "logo.png")).toString("base64");
const image = '<image x="0" y="0" width="1024" height="1024" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,' + logo + '"/>';
const svg = background => '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">' + (background ? '<rect width="1024" height="1024" fill="#fff"/>' : "") + image + "</svg>";
const flatSvg = svg(true);
const logoSvg = svg(false);

writeFileSync(path.join(root, "build", "icon-flat.svg"), flatSvg);
writeFileSync(path.join(root, "build", "icon.icon", "Assets", "logo.svg"), logoSvg);
const iconDocument = {
	fill: { "automatic-gradient": "srgb:1.00000,1.00000,1.00000,1.00000" },
	groups: [{
		layers: [{ "image-name": "logo.svg", name: "灵枝" }],
		shadow: { kind: "neutral", opacity: 0.5 },
		translucency: { enabled: false, value: 0.3 },
	}],
	"supported-platforms": { circles: ["watchOS"], squares: "shared" },
};
writeFileSync(path.join(root, "build", "icon.icon", "icon.json"), JSON.stringify(iconDocument, null, 2) + "\n");

function render(size) {
	return new Resvg(flatSvg, { fitTo: { mode: "width", value: size } }).render(size, size).asPng();
}

// Windows icon with multiple sizes.
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoPngs = icoSizes.map(render);
const icoHeader = Buffer.alloc(6 + icoSizes.length * 16);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(icoSizes.length, 4);
let icoOffset = icoHeader.length;
icoSizes.forEach((size, index) => {
	const entry = 6 + index * 16;
	icoHeader.writeUInt8(size === 256 ? 0 : size, entry);
	icoHeader.writeUInt8(size === 256 ? 0 : size, entry + 1);
	icoHeader.writeUInt16LE(1, entry + 4);
	icoHeader.writeUInt16LE(32, entry + 6);
	icoHeader.writeUInt32LE(icoPngs[index].length, entry + 8);
	icoHeader.writeUInt32LE(icoOffset, entry + 12);
	icoOffset += icoPngs[index].length;
});
const ico = Buffer.concat([icoHeader, ...icoPngs]);
writeFileSync(path.join(root, "build", "icon.ico"), ico);

// Linux icon and the Next.js browser and home-screen icons.
writeFileSync(path.join(root, "build", "icon.png"), render(512));
writeFileSync(path.join(root, "app", "icon.png"), render(512));
writeFileSync(path.join(root, "app", "apple-icon.png"), render(180));

// Full-resolution macOS fallback icon. Icon Composer uses the same source
// logo.svg with a white document fill for current macOS releases.
const icnsTypes = new Map([
	[16, "icp4"],
	[32, "icp5"],
	[64, "icp6"],
	[128, "ic07"],
	[256, "ic08"],
	[512, "ic09"],
	[1024, "ic10"],
]);
const icnsChunks = [...icnsTypes].map(([size, type]) => {
	const png = render(size);
	const chunk = Buffer.alloc(8);
	chunk.write(type, 0, 4, "ascii");
	chunk.writeUInt32BE(png.length + chunk.length, 4);
	return Buffer.concat([chunk, png]);
});
const icnsBody = Buffer.concat(icnsChunks);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write("icns", 0, 4, "ascii");
icnsHeader.writeUInt32BE(icnsBody.length + icnsHeader.length, 4);
writeFileSync(path.join(root, "build", "icon.icns"), Buffer.concat([icnsHeader, icnsBody]));

console.log("Generated app, Windows, Linux, and macOS icons from pictures/logo.png.");
