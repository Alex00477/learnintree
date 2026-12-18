import { readOrganizationAction, sourceDirectory, SourceOrganizationInputError } from "@/src/server";
import { emit } from "@/src/core";
export const dynamic = "force-dynamic";
export async function GET() {
	try { return Response.json(sourceDirectory.read()); }
	catch { return Response.json({ error: "Could not read conversation folders." }, { status: 500 }); }
}
export async function POST(request: Request) {
	try {
		const result = sourceDirectory.change(await readOrganizationAction(request));
		emit("sources-changed", {});
		return Response.json(result);
	} catch (error) {
		if (error instanceof SourceOrganizationInputError) return Response.json({ error: error.message }, { status: 400 });
		return Response.json({ error: "Could not update conversation folders." }, { status: 500 });
	}
}
