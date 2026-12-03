<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# 글쓰기 기준

이 저장소의 한국어 글 모두에 적용한다. 문서, 커밋 메시지, PR 본문, 한국어 주석과 화면 문구, 메모가 대상이다. 수업·문제·해설은 `docs/lesson-writing-guide.md`의 「지침」이 따로 정하고, 그 2절의 낱말 목록은 여기에도 그대로 쓴다.

- 엠대시(—)를 쓰지 않는다. 앞뒤 관계를 연결어미, 쉼표, 콜론으로 밝히거나 문장을 나눈다. 영어 주석에서도 줄인다.
- 클로드 사투리를 쓰지 않는다. 덩어리, 갈래·갈린다, 짚다, 걷어내다, 닫는다(끝내다), 못 박다, 조용히(알림 없이), 함께 본다(비교한다), 따로 논다, 흔들린다, 샌다, 결, 「~하는 구조입니다」, 그리고 축·기둥·자리·칸을 비유로 쓰는 것이 그렇다. 좌표축, 각기둥, 십의 자리, 끌어다 놓는 칸처럼 수학과 화면의 실제 이름은 그대로 둔다.
- 「A가 아니라 B」, 「핵심은 ~다」, 「단순히 ~을 넘어」를 연달아 쓰지 않는다. 할 말을 바로 단언한다.
- 문장은 서술어로 끝맺는다. 조사를 빼고 명사를 늘어놓지 않고, 일상어로 충분한 곳에 비유어를 쓰지 않는다.
- 굵은 글씨는 정말 놓치면 안 되는 곳에만 쓴다.

# 코드에서 피할 것

[List of Slop](https://ohadravid.github.io/posts/2026-11-list-of-slop/)을 기준으로 [2026-12-02 점검](docs/slop-audit-2026-12-02.md)에서 반복해 나온 것들이다.

- 경계에서 한 번 파싱하고 안쪽에서는 믿는다. Prisma JSON 컬럼과 블록 payload를 `as unknown as`로 단언하지 말고, 읽는 함수 하나에서 zod로 파싱한다. 이미 검증한 값을 다시 trim하거나 검사하지 않는다.
- 헬퍼를 새로 만들기 전에 같은 일을 하는 것을 찾는다. 수식이 든 글은 `src/shared/rich-text.ts`의 `splitRichText`로 나눈다.
- 수식, SVG path, JSON, URL을 정규식으로 다루지 않는다.
- 쓰는 곳이 없거나 테스트만 쓰는 export를 남기지 않는다. 코드를 옮기면 그 위의 문서 주석도 함께 옮긴다.
- 테스트는 앱의 동작을 단언한다. 실패할 수 없는 단언, Node나 라이브러리의 동작 검사, 개수를 그대로 박은 변경 감지는 쓰지 않는다.
