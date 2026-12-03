import { TeachingService } from '@/server/teaching-service';
import { getDatabase } from '@/server/db';
import { assertSameOrigin, assertShownAccount, requireUser } from '@/server/auth';
import { handle, json, readJson } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The teaching side of the editor. Signing in is always required: a learner is somebody's, never the shared editor's. */
export function GET(request: Request) {
  return handle(async () => json({ teaching: await new TeachingService(getDatabase()).view((await requireUser(request)).id) }));
}

export function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    const user = await requireUser(request);
    assertShownAccount(request, 'X-Teaching-User-Id', user.id);
    return json(await new TeachingService(getDatabase()).act(user.id, await readJson(request)));
  });
}
