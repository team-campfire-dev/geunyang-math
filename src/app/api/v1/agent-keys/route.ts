import { AgentKeyService } from '@/server/agent';
import { getDatabase } from '@/server/db';
import { assertSameOrigin, assertShownAccount, requireUser } from '@/server/auth';
import { handle, json, readJson } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The codes this account has given an AI. Signing in is always required: a code writes as somebody, never as the shared editor. */
export function GET(request: Request) {
  return handle(async () => json({ view: await new AgentKeyService(getDatabase()).view((await requireUser(request)).id) }));
}

export function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    const user = await requireUser(request);
    assertShownAccount(request, 'X-Agent-Keys-User-Id', user.id);
    return json(await new AgentKeyService(getDatabase()).act(user.id, await readJson(request)));
  });
}
