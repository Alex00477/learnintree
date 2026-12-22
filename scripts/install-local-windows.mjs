/** Rebuild and update an existing local Windows install. Never launches the app.
 * Native PowerShell owns backup/replace/rollback; Node owns build and staging.
 * See docs/local-windows-install.md before changing this transaction. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DEFAULT_INSTALL = "D:/aitool/灵枝";
const HELPER = path.join(ROOT, "scripts", "lib", "local-windows-install.ps1");
const EXE = "LearnInTree.exe";
const SERVER = "resources/server/standalone";
const BUFFER = Buffer.allocUnsafe(1024 * 1024);

function inside(parent, child) {
	const relative = path.relative(parent, child);
	return !relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}
function physical(filename, optional = false) {
	const absolute = path.resolve(filename), base = path.parse(absolute).root;
	let current = base;
	for (const part of path.relative(base, absolute).split(path.sep).filter(Boolean)) {
		current = path.join(current, part);
		const stat = fs.lstatSync(current, { throwIfNoEntry: false });
		if (!stat && optional) return;
		if (!stat) throw new Error("Missing path: " + current);
		if (stat.isSymbolicLink()) throw new Error("Refusing linked path: " + current);
		if (current !== absolute && !stat.isDirectory()) throw new Error("Not a directory: " + current);
	}
}
function hash(filename) {
	const digest = crypto.createHash("sha256"), fd = fs.openSync(filename, "r");
	try {
		let count;
		while ((count = fs.readSync(fd, BUFFER, 0, BUFFER.length, null)) > 0) digest.update(BUFFER.subarray(0, count));
	} finally { fs.closeSync(fd); }
	return digest.digest("hex");
}
function json(filename) { return JSON.parse(fs.readFileSync(filename, "utf8")); }
function writeJson(filename, value) { fs.writeFileSync(filename, JSON.stringify(value, null, 2) + "\n"); }
function privateName(name) {
	return /^(data|core-plugin-data|auth\.json(?:\..*)?|\.env(?:\..*)?|(?:chatgpt|github-copilot|xai)-credentials\.json.*)$/i.test(name);
}
function privateFree(server) {
	for (const name of fs.readdirSync(server)) if (privateName(name)) throw new Error("Refusing private data/credentials in server payload: " + name);
}
function installDirectory(input) {
	if (!path.isAbsolute(input)) throw new Error("--install-dir must be an absolute path");
	const target = path.resolve(input);
	if (path.parse(target).root.length !== 3 || target === path.parse(target).root) throw new Error("Use an existing installation on a local Windows drive");
	physical(target);
	if (!fs.statSync(target).isDirectory()) throw new Error("Installation directory does not exist: " + target);
	const protectedRoots = [ROOT, ...[process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean).map(base => path.join(base, "LearnHarness"))];
	if (protectedRoots.some(protectedRoot => inside(protectedRoot, target) || inside(target, protectedRoot))) throw new Error("Installation must not overlap the workspace or user profile");
	for (const relative of [EXE, "resources/app.asar", SERVER + "/server.js"]) {
		const file = path.join(target, relative);
		physical(file);
		if (!fs.statSync(file).isFile()) throw new Error("Not an existing LearnInTree installation: " + file);
	}
	privateFree(path.join(target, SERVER));
	return target;
}

/** Links may only point into the current package or the freshly traced modules.
 * Traverse resolved ancestors to detect cycles, but retain duplicate package paths. */
function snapshot(root, allowedLinkRoots = []) {
	const directories = [], files = [], links = [];
	function visit(relative, ancestors) {
		const full = path.join(root, relative), info = fs.lstatSync(full);
		if (info.isSymbolicLink()) {
			const resolved = fs.realpathSync(full);
			if (!allowedLinkRoots.some(base => inside(base, resolved))) throw new Error("Refusing external dependency link: " + full);
			links.push({ path: relative, target: resolved });
		}
		const stat = fs.statSync(full);
		if (stat.isDirectory()) {
			const real = fs.realpathSync(full).toLowerCase();
			if (ancestors.has(real)) throw new Error("Dependency link cycle: " + full);
			if (relative) directories.push(relative.split(path.sep).join("/"));
			const next = new Set(ancestors).add(real);
			for (const name of fs.readdirSync(full).sort()) visit(path.join(relative, name), next);
		} else if (stat.isFile()) {
			files.push({ path: relative.split(path.sep).join("/"), size: stat.size, sha256: hash(full) });
		} else throw new Error("Unsupported package entry: " + full);
	}
	visit("", new Set());
	return { directories: directories.sort(), files: files.sort((a, b) => a.path.localeCompare(b.path)), links };
}
function compare(expected, actual, label) {
	const normalized = value => JSON.stringify({ directories: [...value.directories].sort(), files: value.files.map(({ path: relative, size, sha256 }) => ({ path: relative, size, sha256 })).sort((a, b) => a.path.localeCompare(b.path)) });
	if (normalized(expected) !== normalized(actual)) throw new Error("File inventory/hash mismatch: " + label);
}
function acquireLock(filename, metadata) {
	physical(filename, true);
	let fd;
	try { fd = fs.openSync(filename, "wx"); }
	catch (error) {
		if (error.code === "EEXIST") throw new Error("Install/build lock exists; do not remove it until its process has stopped: " + filename);
		throw error;
	}
	try { fs.writeFileSync(fd, JSON.stringify(metadata, null, 2)); }
	catch (error) { fs.closeSync(fd); fs.unlinkSync(filename); throw error; }
	return () => {
		fs.closeSync(fd);
		physical(filename);
		if (json(filename).runId !== metadata.runId) throw new Error("Lock owner changed: " + filename);
		fs.unlinkSync(filename); // Only this invocation's regular lock file, never a directory.
	};
}

async function main() {
	const args = process.argv.slice(2);
	let requested = DEFAULT_INSTALL;
	if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
		console.log('Usage: npm run desktop:install-local -- [--install-dir "D:/aitool/灵枝"]\n\nRebuilds and updates an EXISTING Windows x64 installation with backup and hash verification.\nNo tests, publication, app launch, user-data changes, registry or shortcut changes.');
		return;
	}
	if (args.length) {
		if (args.length !== 2 || args[0] !== "--install-dir" || !args[1].trim()) throw new Error("Unknown arguments; use --help");
		requested = args[1];
	}
	if (process.platform !== "win32" || process.arch !== "x64") throw new Error("This workflow requires Windows x64");
	if (!process.env.npm_execpath || !fs.existsSync(process.env.npm_execpath)) throw new Error("Run through npm run desktop:install-local");
	physical(ROOT);
	const target = installDirectory(requested), pkg = json(path.join(ROOT, "package.json"));
	const { extractFile } = await import("@electron/asar");
	const installedPackage = JSON.parse(extractFile(path.join(target, "resources/app.asar"), "package.json").toString());
	if (installedPackage.name !== pkg.name) throw new Error("Installed application does not match this project");
	const builder = path.join(ROOT, "node_modules/electron-builder/cli.js");
	if (!fs.existsSync(builder)) throw new Error("Missing dependencies; run npm ci and npm run plugins:setup first");
	const runId = new Date().toISOString().replace(/[-:.]/g, "") + "-" + crypto.randomBytes(4).toString("hex");
	const relativeOutput = "dist/local-install-" + runId;
	const output = path.join(ROOT, relativeOutput), packaged = path.join(output, "win-unpacked");
	const stage = path.join(target, ".update-staging-" + runId), backup = path.join(target, ".update-backups", runId);
	const metadata = { schemaVersion: 1, runId, processId: process.pid, workspace: ROOT, installDir: target, version: pkg.version, startedAt: new Date().toISOString() };
	const releases = [];
	let logFd, logFailed = false, phase = "preflight", completed = false;
	function log(message) {
		const line = "[install-local] " + message + "\n";
		process.stdout.write(line);
		append(line);
	}
	function append(data) {
		if (logFd === undefined || logFailed) return;
		try { fs.writeSync(logFd, data); }
		catch { logFailed = true; console.error("[install-local] Cannot append build log; transaction status is recorded separately."); }
	}
	function run(binary, parameters) {
		log("Running " + path.basename(binary) + " " + parameters.join(" "));
		return new Promise((resolve, reject) => {
			const child = spawn(binary, parameters, { cwd: ROOT, env: process.env, windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
			child.stdout.on("data", chunk => { process.stdout.write(chunk); append(chunk); });
			child.stderr.on("data", chunk => { process.stderr.write(chunk); append(chunk); });
			child.on("error", reject);
			child.on("close", (code, signal) => code === 0 ? resolve() : reject(new Error("Command failed (" + (signal || code) + "): " + path.basename(binary))));
		});
	}
	function powershell(action, extra = []) {
		const binary = path.join(process.env.SystemRoot || "C:/Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
		return run(binary, ["-NoLogo", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", HELPER, "-Action", action, "-InstallDir", target, "-WorkspaceRoot", ROOT, "-OwnerProcessId", String(process.pid), ...extra]);
	}
	function status(state, extra = {}) {
		writeJson(path.join(output, "workflow-status.json"), { ...metadata, phase, status: state, updatedAt: new Date().toISOString(), backupDir: backup, stageDir: stage, ...extra });
	}
	try {
		const lockRoot = path.join(fs.realpathSync(os.tmpdir()), "LearnInTree-local-install-locks");
		physical(lockRoot, true);
		fs.mkdirSync(lockRoot, { recursive: true });
		const workspaceKey = crypto.createHash("sha256").update(fs.realpathSync(ROOT).toLowerCase()).digest("hex");
		releases.push(acquireLock(path.join(lockRoot, workspaceKey + ".lock"), metadata));
		releases.push(acquireLock(path.join(target, ".update-install.lock"), metadata));
		await powershell("Check");
		for (const relative of [".next/lock", ".next/dev/lock"]) if (fs.existsSync(path.join(ROOT, relative))) throw new Error("Next build/dev lock exists; close the server and inspect the lock before retrying: " + relative);
		physical(output, true);
		fs.mkdirSync(output, { recursive: true });
		logFd = fs.openSync(path.join(output, "build.log"), "wx");
		log("Target: " + target + "; output: " + output);
		phase = "build"; status("running");
		await run(process.execPath, [process.env.npm_execpath, "run", "build"]);
		phase = "server-payload"; status("running");
		await run(process.execPath, [path.join(ROOT, "scripts/build-server.mjs")]);
		phase = "package"; status("running");
		await run(process.execPath, [builder, "--win", "--x64", "--dir", "--publish", "never", "--config.directories.output=" + relativeOutput]);

		phase = "validate-package"; status("running");
		physical(packaged);
		const server = path.join(packaged, SERVER), asar = path.join(packaged, "resources/app.asar");
		privateFree(server);
		const builtPackage = JSON.parse(extractFile(asar, "package.json").toString());
		if (builtPackage.name !== pkg.name || builtPackage.version !== pkg.version) throw new Error("Packaged name/version mismatch");
		const shell = snapshot(path.join(ROOT, "electron"));
		for (const file of shell.files) {
			const digest = crypto.createHash("sha256").update(extractFile(asar, "electron/" + file.path)).digest("hex");
			if (digest !== file.sha256) throw new Error("Packaged shell is stale: " + file.path);
		}
		const buildId = fs.readFileSync(path.join(ROOT, ".next/BUILD_ID"), "utf8").trim();
		if (!buildId || fs.readFileSync(path.join(server, ".next/BUILD_ID"), "utf8").trim() !== buildId) throw new Error("Packaged BUILD_ID mismatch");
		const pluginIds = json(path.join(ROOT, "core-plugins.json"));
		if (!Array.isArray(pluginIds) || !pluginIds.length || pluginIds.some(id => typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) || new Set(pluginIds).size !== pluginIds.length) throw new Error("Invalid core plugin catalog");
		if (JSON.stringify(fs.readdirSync(path.join(server, "core-plugins")).sort()) !== JSON.stringify([...pluginIds].sort())) throw new Error("Packaged core plugin catalog mismatch");
		for (const id of pluginIds) compare(snapshot(path.join(ROOT, "core-plugins", id)), snapshot(path.join(server, "core-plugins", id)), "core plugin " + id);
		for (const relative of ["server.js", "scripts/plugin-loader.cjs", "public/plugin-loader.js", "src/agent/system-prompt.md", "src/agent/prompts/teacher/20-teaching.md"]) if (!fs.statSync(path.join(server, relative)).isFile()) throw new Error("Missing runtime asset: " + relative);
		if (!fs.statSync(path.join(server, ".next/static")).isDirectory()) throw new Error("Missing static assets");
		const inventory = snapshot(packaged, [packaged, fs.realpathSync(path.join(ROOT, ".next/standalone/node_modules"))]);
		const topLevelEntries = fs.readdirSync(packaged).sort();
		const protectedEntry = name => name.startsWith(".") || privateName(name) || /^(uninstall.*|debug\.log|plugins)$/i.test(name);
		if (topLevelEntries.some(protectedEntry) || ![EXE, "resources", "locales"].every(name => topLevelEntries.includes(name))) throw new Error("Unsafe/incomplete packaged top-level inventory");

		phase = "stage"; status("running", { buildId });
		installDirectory(target); // Recheck the target after a potentially long build.
		physical(stage, true);
		physical(backup, true);
		if (fs.existsSync(stage) || fs.existsSync(backup)) throw new Error("Unique staging/backup path already exists");
		fs.mkdirSync(stage);
		for (const directory of inventory.directories) fs.mkdirSync(path.join(stage, directory), { recursive: true });
		for (const file of inventory.files) fs.copyFileSync(path.join(packaged, file.path), path.join(stage, file.path), fs.constants.COPYFILE_EXCL);
		// --dir omits NSIS-only resources. Keep existing updater configuration/helper.
		for (const relative of ["resources/app-update.yml", "resources/elevate.exe"]) {
			const from = path.join(target, relative), to = path.join(stage, relative);
			physical(from, true);
			if (!fs.existsSync(to) && fs.existsSync(from)) {
				if (!fs.statSync(from).isFile()) throw new Error("Invalid installed updater resource: " + relative);
				const record = { path: relative, size: fs.statSync(from).size, sha256: hash(from), preservedFromInstallation: true };
				fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
				inventory.files.push(record);
			}
		}
		compare(inventory, snapshot(stage), "staging (no dependency links permitted)");
		const manifestFile = path.join(output, "install-manifest.json");
		writeJson(manifestFile, { ...metadata, buildId, packagedDir: packaged, stageDir: stage, backupDir: backup, topLevelEntries, directories: inventory.directories, files: inventory.files, materializedLinks: inventory.links });
		phase = "install-and-verify"; status("running", { buildId });
		await powershell("Install", ["-ManifestPath", manifestFile, "-ManifestSha256", hash(manifestFile)]);
		const result = json(path.join(backup, "install-status.json"));
		if (result.status !== "installed" || result.buildId !== buildId || result.verifiedFiles !== inventory.files.length) throw new Error("Missing successful installation verification; inspect " + backup);
		completed = true;
		phase = "complete";
		status("installed", { buildId, verifiedFiles: result.verifiedFiles, verifiedBytes: result.verifiedBytes });
		log("Installed " + pkg.version + " to " + target + "; verified " + result.verifiedFiles + " files.");
		log("Previous program: " + backup + "; user data was not changed. App was not started.");
	} catch (error) {
		if (fs.existsSync(output)) {
			try { status(completed ? "installed-reporting-error" : "failed", { error: error.message }); } catch { /* Keep the original failure; transaction journal is independent. */ }
		}
		throw error;
	} finally {
		if (logFd !== undefined) fs.closeSync(logFd);
		for (const release of releases.reverse()) {
			try { release(); } catch (error) { console.error("[install-local] Lock requires inspection: " + error.message); }
		}
	}
}

main().catch(error => { console.error("[install-local] " + error.message); process.exitCode = 1; });
