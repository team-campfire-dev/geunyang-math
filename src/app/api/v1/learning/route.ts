import { LearningService } from '@/server/learning-service';
import { getDatabase } from '@/server/db';
import { assertSameOrigin, assertShownAccount, requireUser, sessionUser } from '@/server/auth';
import { handle, json, readJson } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(request: Request) {
  return handle(async () => {
    const service = new LearningService(getDatabase());
    const params = new URL(request.url).searchParams;
    // Signed in, the catalogue is the one this learner may see; signed out, what is open to everybody.
    if (params.get('catalog') === '1') return json(await service.publicCatalog(undefined, (await sessionUser(request))?.id ?? null));
    const lessonKey = params.get('lessonKey');
    if (lessonKey) return json(await service.lessonDocument(lessonKey, (await sessionUser(request))?.id));
    return json(await service.state((await requireUser(request)).id));
  });
}
export function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    const user = await requireUser(request);
    assertShownAccount(request, 'X-Learning-User-Id', user.id);
    return json(await new LearningService(getDatabase()).act(user.id, await readJson(request)));
  });
}
