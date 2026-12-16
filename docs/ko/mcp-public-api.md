[English](../mcp-public-api.md) | 한국어

<!-- 번역 기준: 9e73a9f -->
<!-- 문장·의미 대조: 2026-12-16, 영문 동시 개정본 기준 -->
<!-- 컬렉션·카테고리·작성 이력 문서 대조: 2026-10-30 영문 동시 개정본 -->

# MCP 공개 API

Artifacty의 MCP 서버는 에이전트 간 연동을 위한 기본 인터페이스입니다. 기본적으로 로컬 stdio MCP를 사용합니다. 브라우저 서버에서 토큰으로 보호된 HTTP `/mcp` 엔드포인트를 제공할 수도 있습니다. stdio 브리지 모드를 사용하면 클라이언트의 로컬 stdio 설정으로 중앙 Artifacty 서버에 쓸 수 있습니다. 서버가 대상으로 하는 MCP 프로토콜 버전은 `2025-11-25`이며, `2025-06-18`도 계속 지원합니다.

## 기능

`initialize`는 다음 기능을 알립니다.

- `tools`: 아티팩트 생성, 가져오기, 목록 조회, 읽기, 수정, 아카이브, 복원, 관계 연결·해제, 비교, 감사 조회, 정보 조회입니다.
- `resources`: 정적·동적 읽기 전용 아티팩트 리소스입니다. `subscribe: true`와 `listChanged: true`를 포함합니다.
- `prompts`: 재사용할 수 있는 작업 흐름 프롬프트 템플릿입니다.

서버는 `initialize`에서 클라이언트의 `elicitation` 기능을 확인합니다. 로컬 stdio에서는 새 아티팩트에 관리자의 팀 자동 공유를 적용할지 사용자에게 물을 때만 폼 elicitation을 사용합니다. 자세한 내용은 [팀 자동 공유와 확인](#팀-자동-공유와-확인)을 참조하세요.

## 공개 범위와 접근 제어

관리자는 `/admin/access`에서 사이트 전체 접근 모드를 `public` 또는 `private`으로 선택할 수 있습니다. 공개 모드에서는 아래의 공개 범위 규칙을 유지합니다. 비공개 모드에서는 아티팩트의 공개 범위와 관계없이 개인 사용자 식별 정보가 필요합니다. 아티팩트를 읽을 수 있는 사람은 소유자, 관리자, 명시적으로 공유받은 사용자 또는 팀 구성원으로 제한합니다. 공유받은 사용자는 읽기, 댓글, 편집 권한 중 하나를 가집니다. 사용자에게 직접 부여된 권한과 팀을 통해 부여된 권한 중 가장 높은 권한을 적용합니다.

댓글 권한으로 피드백을 남기고 자신의 댓글을 해결 처리할 수 있습니다. 편집 권한으로는 새 버전도 추가할 수 있습니다. 공유, 아카이브·복원, 리뷰 상태 관리는 소유자와 관리자만 수행할 수 있습니다. stdio 브리지를 포함한 HTTP 전송에서는 토큰 범위를 추가 제한으로 적용합니다. 사용자에게 편집 권한이 있어도 읽기 범위의 토큰으로는 변경 작업을 수행할 수 없습니다. 신뢰할 수 있는 로컬 stdio는 토큰 범위를 검사하지 않지만, 식별된 사용자의 아티팩트 접근 권한은 적용합니다.

비공개 모드에서는 공유 서버 토큰이나 익명 stdio 연결로 아티팩트를 읽거나 생성할 수 없습니다. 에이전트 접근에는 개인 API 토큰을 사용하세요. 공유를 취소하거나 팀 구성원을 제거하면 이후 리소스 읽기, 검색, 실시간 알림에 반영됩니다. HTTP 전송은 관리자의 IP/CIDR 허용 목록도 따릅니다. 전달 헤더가 아닌 TCP 연결 상대의 주소를 사용하며, 로컬 stdio에는 HTTP 출발지 주소가 없습니다.

공개 모드에서는 서버에 사용자 계정이 생긴 뒤부터 아티팩트의 `visibility`와 `ownerUserId`로 접근을 제어합니다. 개인 API 토큰은 사용자를 식별합니다. 공유 `ARTIFACTY_API_TOKEN`은 개인 사용자를 식별하지 않습니다. Artifacty는 이를 익명 호출자로 취급합니다. 익명 호출자는 `public` 아티팩트를 읽을 수 있지만 수정할 수는 없으며, `team`이나 `private` 아티팩트는 읽을 수 없습니다. 인증된 사용자는 `team` 아티팩트를 읽고 수정할 수 있습니다. 단, `ARTIFACTY_TEAM_WRITE=owner`를 설정하면 팀 아티팩트의 쓰기 권한은 소유자와 관리자로 제한됩니다. `public` 아티팩트를 수정하거나 일반 아티팩트 경로로 `private` 아티팩트에 접근하려면 소유자나 관리자여야 합니다.

로컬 stdio는 `ARTIFACTY_API_TOKEN`이 로컬 저장소의 개인 토큰으로 확인될 때만 개인 사용자를 식별합니다. 그렇지 않으면 사용자 계정이 있는 저장소에서 익명으로 취급합니다. 사용자 계정이 생기기 전에는 공개 모드에서 이러한 사용자 접근 검사를 적용하지 않습니다.

호출자가 아티팩트를 읽을 수 없으면 `artifacty_get`과 리소스 읽기는 `ARTIFACT_NOT_FOUND`를 반환하고, 목록 결과에서는 해당 아티팩트를 제외합니다. 아티팩트의 존재 자체가 노출되지 않도록 하는 규칙입니다. 읽기 권한은 있지만 필요한 쓰기 또는 관리 권한이 없으면 도구 결과에 `structuredContent.code === "forbidden"`을 포함합니다. 전체 권한 표는 [README의 보안 모델](../../README.ko.md)을 참조하세요.

## 도구

안정적으로 유지하는 도구 이름은 다음과 같습니다.

- `artifacty_find_related`: 읽기 전용입니다. 아티팩트를 만들기 전에, 호출한 사용자의 아티팩트 중 관련 있을 수 있는 것을 찾습니다. `title`과 선택적인 `content`, `tags`, `limit`(1~10, 기본 5)를 받습니다. 각 후보에는 `score`, 일치한 신호(`matched`: `title`, `tags`, `semantic`), `likelySameDocument`가 들어 있습니다. 결과의 `nextSteps`는 에이전트에게 세 가지 중 무엇을 할지 사람에게 물으라고 안내합니다. 후보를 참조로 연결하기, `artifacty_update`로 후보의 새 버전으로 올리기, 별도 아티팩트로 만들기입니다. 서버의 `initialize` 안내문은 `artifacty_create` 전에 이 도구를 호출하라고 요청합니다.
- `artifacty_create`: 네이티브 Artifacty 아티팩트를 생성합니다. 선택적인 `relations` 배열(`[{ toId, relation }]`)로 같은 호출에서 새 아티팩트를 다른 아티팩트와 연결할 수 있습니다. 선택적인 `visibility`도 받습니다. 값은 `"private"`, `"team"`, `"public"` 중 하나입니다. `visibility`를 생략하면 관리자가 정한 새 아티팩트 기본 공개 범위가 적용되며, 따로 설정하지 않았다면 `"team"`입니다. 관리자가 자동 공유할 팀을 지정했다면, 불리언 값 `autoShare`로 새 아티팩트를 그 팀들과 공유할지 정합니다. 자세한 내용은 [팀 자동 공유와 확인](#팀-자동-공유와-확인)을 참조하세요. 이 공유는 알림을 보내지 않습니다. `artifacty_publish`, `artifacty_import`, `artifacty_collection_create`에도 같은 기본값과 `autoShare`가 적용됩니다.
  - `references`에는 아티팩트 ID를 최대 20개까지 넣을 수 있으며, 각각에 `references` 관계를 추가합니다. 호출에서 아무것도 연결하지 않았고 `skipRelatedCheck`가 `true`가 아니면, 결과에 `relatedCandidates`와 `relatedNextSteps`도 담습니다. 따라서 `artifacty_find_related`를 건너뛴 에이전트도 사람에게 물을 수 있습니다. `artifacty_publish`는 원래 결과를 그대로 유지합니다.
  - `categoryIds`에는 사람이 고른 개인 또는 팀 카테고리 ID를 최대 20개까지 넣을 수 있습니다. 서버는 아티팩트를 만들기 전에 모든 ID를 확인합니다. 알 수 없는 ID이거나 호출한 사용자가 쓸 수 없는 카테고리라면 `CATEGORY_NOT_FOUND`(익명 호출이면 `forbidden`)를 반환하고 아무것도 만들지 않습니다. 확인을 통과하면 서버는 아티팩트를 만든 뒤 모든 카테고리에 한 번에 추가하며, 이 추가는 전부 적용되거나 전혀 적용되지 않습니다. 아티팩트를 만든 뒤에 추가가 실패하면 아티팩트는 그대로 남고, 도구 오류 대신 결과의 `categories.error`로 실패를 알립니다.
  - `autoCategorize`(기본값 `false`)는 서버에 카테고리 배치를 맡깁니다. 에이전트는 사람이 자동 배치를 요청했을 때만 이 값을 설정해야 합니다. 서버는 `artifacty_category_suggest`가 초안(draft)을 평가하는 방식으로 새 아티팩트를 호출한 사용자의 카테고리와 비교합니다. 다음 조건을 모두 만족할 때만 1순위 후보에 추가합니다. `noGoodMatch`가 `false`이고, 점수가 0.25 이상이며, 2순위 후보보다 0.15 이상 높아야 합니다. `categoryIds`도 함께 전달하면 `autoCategorize`는 무시하고 명시한 카테고리를 따릅니다.
  - `categoryIds`나 `autoCategorize`를 전달하면 결과에 `categories: { applied, auto, reason, error? }`가 들어 있습니다. `applied`의 각 항목에는 `categoryId`, `path`, `scope`, `teamName`, `score`가 있으며, `categoryIds`로 지정한 카테고리의 `score`는 `null`입니다. `auto`는 서버가 카테고리를 골랐을 때만 `true`입니다. `reason`은 결정 이유를 설명하고, 배치에 실패하면 `error`(`{ code, message }`)가 표시됩니다.
  - 아무 카테고리에도 배치하지 않았고 호출한 사용자가 카테고리를 하나 이상 가진 로그인 계정이면, 결과에 `categorySuggestions`(`artifacty_category_suggest` 후보와 같은 형태의 후보 최대 3개)와 `categoryNextSteps`도 담습니다. `categoryNextSteps`는 에이전트에게 다음과 같이 안내합니다. 제안을 사람에게 보여 주고 어느 카테고리를 쓸지 묻고, 사람이 고른 뒤에만 `artifacty_category_set_membership`을 호출합니다. 팀 카테고리는 팀 전체에 보인다는 점을 알리고, `autoCategorize`는 요청이 있을 때만 사용합니다. 익명 호출이나 카테고리가 없는 계정에는 두 필드 모두 없습니다. 카테고리가 없는 계정이면 서버는 임베딩 제공자를 호출하지 않으며, 임베딩을 껐다면 제목과 태그의 겹침만으로 제안합니다.
- `artifacty_publish`: 이전 버전과의 호환성을 위한 `artifacty_create`의 별칭입니다. `categoryIds`, `autoCategorize`, `autoShare`를 받고 `categories`, `categorySuggestions`, `categoryNextSteps`, `sharing`도 같은 방식으로 반환하지만, `relatedCandidates`는 담지 않습니다.
- `artifacty_import`: 외부 Claude, Codex, Gemini, Copilot, Cursor, Artifacty 또는 일반 payload를 변환합니다. `visibility`와 `autoShare`도 받으며 `sharing`을 반환합니다.
- `artifacty_list`: `query`, `tag`, `sourceAgent`, `artifactType`, `publisher`, `createdAfter`, `createdBefore`, `reviewStatus`, `relatedTo`, `relation`, `mode`, `includeArchived`, `view`, `limit`, `offset`으로 아티팩트 목록을 조회합니다. `relatedTo`는 지정한 아티팩트 ID와 어느 방향으로든 관련된 아티팩트로 결과를 제한하며, `relation`은 지정한 관계 이름으로 추가 제한합니다. `publisher`는 `publisherId`, `publisherUserId`, `ownerUserId`와 일치하는 항목을 찾습니다. `createdAfter`/`createdBefore`는 ISO 날짜 또는 날짜·시간을 받습니다. 파싱할 수 없으면 `isError: true` 결과와 `structuredContent.code === "invalid_filter"`를 반환합니다. `view`는 ID 또는 이름으로 저장된 뷰를 지정합니다([영문 로드맵 8절](../roadmap-design.md#8-dashboard-filters-and-saved-views) 참조). 먼저 해당 뷰의 필터를 적용한 다음, `view`와 함께 전달된 다른 인수로 해당 필터만 덮어씁니다. `mode`는 `"keyword"`, `"semantic"`, `"hybrid"` 중 하나입니다([영문 로드맵 6절](../roadmap-design.md#6-semantic-search) 참조). `query`를 지정하면 `hybrid`가 기본값이며, 다른 제공자를 선택하지 않으면 기본 포함 ONNX 모델을 사용합니다([임베딩 안내](embeddings.md) 참조). 임베딩을 끄거나 사용할 수 없으면 `semantic`/`hybrid`는 별도 오류 없이 `keyword`로 대체되며, 응답의 `search.fallback`은 `true`가 됩니다. 응답에는 `search.mode`가 포함됩니다. `semantic`/`hybrid` 결과에는 아티팩트별 `searchScore`도 포함됩니다.
- `artifacty_get`: `id`와 선택적인 `version`으로 아티팩트 하나를 읽습니다. 응답에는 `relations: { outgoing, incoming }`이 포함됩니다. 각 항목에는 관련 아티팩트의 요약이 들어가며, 대상이 더 이상 없으면 `missing: true`를 포함합니다. `includeComments: true`를 전달하면 요청한 버전의 열린 댓글, 즉 미해결 상태이면서 삭제되지 않은 댓글을 `comments`로 함께 반환합니다. 기본적으로 댓글은 포함하지 않습니다.
- `artifacty_update`: 변경 불가능한 버전을 추가합니다. 선택적인 `expectedVersion`을 받으며, 여기에 `artifacty_get`이 반환한 `latestVersion`을 전달합니다. 그 사이 아티팩트가 다른 `latestVersion`으로 바뀌었다면 새 버전을 생성하지 않습니다. 대신 `isError: true` 도구 결과에 `structuredContent.code === "version_conflict"`와 `structuredContent.latestVersion`을 포함합니다. 이를 통해 동시에 이루어진 다른 변경 사항이 알림 없이 덮어써지는 일을 방지합니다. 에이전트는 수정할 때 마지막 `artifacty_get`의 `latestVersion`을 `expectedVersion`으로 전달하는 것이 좋습니다. `artifacty_create`와 같은 선택적 `relations` 배열도 받습니다. 수정해도 공개 범위는 바뀌지 않으며, `visibility` 인자는 무시됩니다. 공개 범위를 바꾸려면 `artifacty_set_visibility`를 사용하세요.
- `artifacty_archive` / `artifacty_restore`: 아카이브 상태를 전환합니다. 사용자 계정이 하나라도 있으면 아티팩트 소유자 또는 관리자여야 합니다.
- `artifacty_set_visibility`: `id`의 `visibility`를 `"private"`, `"team"`, `"public"` 중 하나로 변경합니다. 사용자 계정이 하나라도 있으면 아티팩트 소유자 또는 관리자여야 합니다.
- `artifacty_get_sharing`: 읽기 전용입니다. `id`의 `{ userIds, teamIds, userPermissions, teamPermissions }`를 반환합니다. 아티팩트 소유자 또는 관리자여야 하며, 다른 호출자는 `isError: true` 결과를 받습니다.
- `artifacty_set_sharing`: 쓰기 도구입니다. `id`의 공유 설정을 바꾸고 바뀐 공유 대상을 반환합니다. 기본 동작은 병합입니다. `add.users`와 `add.teams`에는 `[{ id, permission? }]`을, `remove.userIds`와 `remove.teamIds`에는 ID 배열을 넘깁니다. `add` 항목은 해당 사용자나 팀의 권한을 지정한 값으로 설정하며, 기존 권한보다 낮아지는 경우에도 그대로 적용합니다. 어떤 권한을 줄지는 호출자가 정합니다. 권한을 생략하면 이미 공유된 대상은 기존 권한을 유지하고, 새 대상에는 관리자가 정한 기본 공유 권한이 적용됩니다. 따로 설정하지 않았다면 `"read"`입니다. 브라우저 양식처럼 공유 대상 전체를 지정하려면 `add`와 `remove` 대신 `replace: { userIds, teamIds, userPermissions?, teamPermissions? }`를 넘기세요. `makePrivate: true`만 넘기면 모든 사용자·팀 공유를 제거하고 공개 범위를 `"private"`으로 바꿉니다. 이 변경은 하나의 트랜잭션으로 처리하며 `artifact-make-private` 감사 기록을 하나 남깁니다. 이때 결과에는 `visibility`, `previousVisibility`, `removed: { userIds, teamIds }`도 들어 있습니다. 공유 링크는 소유자나 관리자가 폐기할 때까지 계속 유효합니다. `makePrivate`는 `add`, `remove`, `replace`와 함께 쓸 수 없습니다. 아티팩트 소유자 또는 관리자여야 하며, 잘못된 입력이나 거부된 호출은 `isError: true`를 반환합니다. 새로 추가된 사용자와 새로 추가된 팀의 구성원은 공유 알림을 받습니다. 프라이빗 서버 모드에서는 공유 설정이, 퍼블릭 모드에서는 공개 범위가 접근을 결정합니다.
- `artifacty_link`: 한 아티팩트(`id`)에서 다른 아티팩트(`toId`)로 유형과 방향이 있는 관계를 만듭니다. `relation` 이름은 `derived-from`, `supersedes`, `reviews`, `references`, `part-of` 중 하나입니다.
- `artifacty_unlink`: 동일한 `id`, `toId`, `relation`을 지정해 기존 관계를 제거합니다.
- `artifacty_comment`: 아티팩트(`id`)에 댓글이나 답글을 추가합니다. `body`는 Markdown이며 최대 16 KB입니다. 선택적으로 `version`(기본값은 최신 버전), `anchor`(형식별 렌더링 힌트로, 예를 들어 `{ line: 42 }`이며 콘텐츠와 일치하는지 검증하지 않음), `parentId`를 받습니다. 답글은 최상위 댓글에만 달 수 있습니다. 스레드 깊이는 한 단계이므로 대상 댓글이 답글이어서는 안 됩니다.
- `artifacty_resolve_comment`: 댓글(`id`, `commentId`)을 해결 상태로 표시합니다.
- `artifacty_set_review_status`: 아티팩트(`id`)의 `status`를 `none`, `pending`, `changes-requested`, `approved` 중 하나로 설정합니다. 사용자 계정이 하나라도 있으면 아티팩트 소유자 또는 관리자여야 합니다. `approved` 이후 새 버전이 추가되면 자동으로 `pending`으로 되돌리고, 해당 수정의 감사 메타데이터에 기록합니다.
- `artifacty_diff`: `id`와 선택적인 `from`/`to`로 아티팩트의 두 버전을 비교합니다. 기본값은 `to` = 최신 버전, `from` = `to - 1`입니다. `view`는 `structured` 또는 `lines`입니다. JSON 계열 형식인 `json`, `sarif`, `csv`, `notebook`, `bundle`에서는 `structured`가 기본값이고, 그 외에는 `lines`가 기본값입니다. `content[].text`에 간결한 unified diff 텍스트를 반환하고, `structuredContent`에 구조화된 diff를 반환합니다. 구조화된 결과에는 JSON 경로 항목, CSV 행·셀 항목, 단어 단위 강조 범위가 포함된 줄 항목, 번들의 파일별 항목이 들어갑니다. 결과 수는 `ARTIFACTY_MAX_DIFF_ENTRIES`로 제한하며 기본값은 5000입니다. 한도에 도달하면 `structuredContent.structuredDiff.truncated`를 설정합니다.
- `artifacty_audit`: 감사 이벤트 목록을 조회합니다. `GET /api/audit`와 같은 규칙을 따릅니다. 아티팩트와 관계없는 저장소 전체 기록(로그인, 사용자, 토큰, Webhook, 설정)은 `admin` 범위가 있는 관리자 인증 정보에만 반환합니다. 다른 호출자는 읽을 수 있는 아티팩트의 이력만 받습니다. 개인 API 토큰 없이 연결한 로컬 stdio는 로컬 운영자로 취급하므로 `artifacty audit`처럼 전체 기록을 받습니다. Webhook 기록에는 Webhook URL의 스킴, 호스트, 포트만 표시합니다.
- `artifacty_info`: 저장소 경로, 브라우저 URL, 전송 방식, 프로토콜 정보를 반환합니다. 절대 경로인 `store`는 로컬 stdio에서만 반환하며, stdio 브리지를 거치는 경우를 포함해 HTTP MCP에서는 이 필드를 생략합니다. 의미 검색용 임베딩 제공자의 설정 여부를 알리는 `embeddings: { provider, model } | null`도 포함합니다. 관리자가 정한 새 아티팩트와 공유의 기본값은 `artifactDefaults: { visibility, autoShareTeams: [{ teamId, permission }], sharePermission, mcpShareConfirmation } | null`로 알려 주며, 팀은 ID로만 표시합니다.
- `artifacty_wait`: `{ artifactId?, tag?, type?, timeoutMs }`로 필터와 대기 시간을 지정합니다. `timeoutMs` 동안 필터와 일치하는 첫 변경 이벤트를 기다리며, 기본값은 30000, 최댓값은 120000입니다. 이벤트가 오면 `structuredContent.event`로 반환하고, 시간 안에 오지 않으면 `{ timedOut: true }`를 반환합니다. 모든 전송 방식에서 작동합니다. `resources/subscribe`가 알림을 푸시할 수 없는 상태 비저장 HTTP 전송도 포함합니다(아래 리소스 절 참조). 푸시 알림을 받을 수 없는 클라이언트가 사용할 수 있는 롱 폴링 기능입니다.

### 팀 자동 공유와 확인

관리자는 모든 새 아티팩트를 공유할 팀을 지정할 수 있습니다(**Access** > **Defaults for new artifacts** > **Automatic team sharing**). 프라이빗 서버 모드에서는 이 공유로 해당 팀이 곧바로 아티팩트에 접근할 수 있습니다. 비공개 문서를 원하는 사용자가 실수로 팀에 공유하지 않도록, MCP 생성 도구(`artifacty_create`, `artifacty_publish`, `artifacty_import`, `artifacty_collection_create`)는 불리언 값 `autoShare`를 받습니다.

- `autoShare: true`는 새 아티팩트를 자동 공유 팀과 공유합니다.
- `autoShare: false`는 이 팀 공유 없이 아티팩트를 만듭니다. `visibility`는 바꾸지 않습니다.

서버의 `initialize` 안내문과 도구 설명은 에이전트에게 다음과 같이 안내합니다. 사용자가 이미 답하지 않았다면 아티팩트를 만들기 전에 팀과 권한을 밝혀 공유 여부를 묻고, 그 답을 `autoShare`로 넘깁니다. 자동 공유 팀이 없으면 `autoShare`는 아무 영향이 없으며 아래 절차도 적용하지 않습니다.

자동 공유 팀이 있는데 에이전트가 `autoShare`를 생략하면, 서버는 아무것도 만들기 전에 다음과 같이 처리합니다.

1. **클라이언트가 폼 elicitation을 지원하는 경우.** 클라이언트가 `initialize`에서 `capabilities.elicitation`을 알렸다는 뜻입니다. 2025-06-18에서는 `{}`, 2025-11-25에서는 `{ "form": {} }` 또는 `{}`입니다. `url`만 있는 기능은 해당하지 않습니다. 서버는 같은 stdio 연결로 클라이언트에 `elicitation/create` 요청을 보냅니다. 요청 ID는 `"artifacty-1"` 같은 문자열이며 클라이언트의 요청 ID와 겹치지 않습니다. 2025-11-25에서는 요청에 `"mode": "form"`을 넣고, 2025-06-18에서는 `mode`를 넣지 않습니다. `message`는 서버 기본 언어(영어 또는 한국어)로 아티팩트 제목, 팀, 권한을 알려 줍니다. 스키마는 평평한 객체입니다.

   ```json
   { "type": "object", "properties": { "share": { "type": "boolean", "title": "다음 팀과 공유: 연구소 (읽기)", "description": "끄면 이 팀들과 공유하지 않고 아티팩트를 만듭니다.", "default": true } }, "required": ["share"] }
   ```

   서버는 사용자의 답에 따라 다음과 같이 처리합니다.

   - `accept`이고 `content.share`가 `true` 또는 `false`: 그 값에 따라 팀 공유를 적용하거나 적용하지 않고 아티팩트를 만듭니다.
   - `decline`: 팀 공유 없이 아티팩트를 만듭니다. 호출에서 `visibility`를 지정하지 않았다면 공개 범위는 `"private"`입니다. 결과의 `sharingNextSteps`가 이 사실을 알려 줍니다.
   - `cancel`: 아무것도 만들지 않고 `structuredContent.code`가 `SHARE_CONFIRMATION_CANCELLED`인 도구 오류를 반환합니다.
   - `accept`인데 `share`가 불리언이 아님: 아무것도 만들지 않고 `SHARE_CONFIRMATION_INVALID`를 반환합니다.
   - 120초 안에 답이 없음: 아무것도 만들지 않고, 해당 요청 ID로 `notifications/cancelled`를 보낸 뒤 `SHARE_CONFIRMATION_TIMEOUT`을 반환합니다. 대기 시간은 `ARTIFACTY_MCP_ELICITATION_TIMEOUT_MS`로 바꿀 수 있으며 최댓값은 600000입니다. 늦게 도착한 답은 무시합니다.
   - JSON-RPC 오류 응답(예: 클라이언트가 결국 폼을 표시할 수 없는 경우): 2단계로 넘어갑니다.

   서버는 답을 기다리는 동안에도 다른 도구 호출을 포함한 클라이언트의 다른 요청에 계속 응답합니다. 아티팩트를 만들 때마다 따로 묻습니다.

2. **클라이언트가 elicitation을 지원하지 않거나, 전송 방식이 서버에서 클라이언트로 요청을 보낼 수 없는 경우.** 이 기능이 없는 클라이언트, 브리지 모드(`ARTIFACTY_MCP_MODE=bridge`), HTTP `/mcp` 엔드포인트가 여기에 해당합니다. 관리자의 **Confirmation before MCP sharing** 설정(`artifactDefaults`의 `mcpShareConfirmation`)에 따라 처리합니다.

   - `ask`(기본값): 아무것도 만들지 않고 `isError: true`와 `structuredContent: { code: "SHARE_CONFIRMATION_REQUIRED", teams: [{ teamId, teamName, permission }] }`를 담은 도구 오류를 반환합니다. 오류 문구는 에이전트에게 나열된 팀과 공유할지 사용자에게 물은 뒤 `autoShare: true` 또는 `autoShare: false`로 다시 호출하라고 안내합니다.
   - `notify`: 팀 공유를 적용해 아티팩트를 만듭니다. 결과의 `sharingNextSteps`는 에이전트에게 이 사실을 사용자에게 알리고, `artifacty_set_sharing`(`remove.teamIds` 또는 `makePrivate: true`)으로 공유를 해제할 수 있다고 제안하도록 안내합니다.

이 도구들의 생성 결과에는 항상 `sharing: { autoShared: [{ teamId, teamName, permission }], confirmation }`이 들어 있습니다. `autoShared`는 실제로 적용한 팀 공유입니다. `confirmation`은 `argument`(호출에서 `autoShare`를 넘김), `accepted` 또는 `declined`(사용자가 elicitation에 답함), `notify`(`notify` 설정에 따라 공유함), `none`(자동 공유 팀 없음) 중 하나입니다. HTTP `POST /api/artifacts`와 `POST /api/import`도 같은 `autoShare`를 받고 `sharing.autoShared`를 반환합니다. HTTP에서 `autoShare`를 생략하면 이전과 같이 자동 공유를 적용합니다.

### 카테고리 도구

카테고리 도구는 개인 API 토큰처럼 개인 사용자를 식별하는 인증이 필요합니다. 익명 호출자나 공유 서버 토큰은 `structuredContent.code === "forbidden"`인 도구 오류를 받습니다. `write` 범위가 없는 토큰은 쓰기 도구 세 개를 목록에서 볼 수 없고 호출할 수도 없습니다. 카테고리, 팀 구성원 규칙, 한도는 브라우저와 같습니다. 자세한 내용은 [아티팩트 정리](organizing-artifacts.md#에이전트에게-카테고리-정리-맡기기)를 참고하세요.

- `artifacty_category_list`: 읽기 전용입니다. `{ artifactId? }`를 받아 `{ categories, teams }`를 반환합니다. 각 카테고리에는 `id`, `name`, `scope`(`personal` 또는 `team`), `parentId`, `teamId`, `teamName`, `artifactCount`(호출자가 읽을 수 있는 아티팩트 수), 그리고 `"Projects / Alpha"`처럼 읽기 쉬운 경로인 `path`가 들어 있습니다. `artifactId`를 지정하면 각 카테고리에 `containsArtifact`도 표시합니다. `teams`는 호출자가 팀 카테고리를 만들 수 있는 팀 목록입니다.
- `artifacty_category_create`: 쓰기 도구입니다. `{ name, scope?, teamId?, parentId? }`로 카테고리를 만들고, `path`를 포함해 반환합니다. `scope`의 기본값은 `personal`입니다. 팀 카테고리에는 `teamId`가 필요하며, 해당 팀의 모든 구성원이 볼 수 있습니다. `parentId`는 같은 개인 또는 팀 범위의 카테고리여야 합니다. 같은 부모 아래에 이름이 겹치면 `CATEGORY_EXISTS`를 반환합니다.
- `artifacty_category_set_membership`: 쓰기 도구입니다. `{ categoryId, artifactIds, present, dryRun? }`로 아티팩트 1~200개를 카테고리 하나에 추가(`present: true`)하거나 제거(`present: false`)합니다. 예를 들어 잘못 추가한 아티팩트를 뺄 때 사용합니다. 소속을 제거해도 아티팩트는 바뀌거나 삭제되지 않습니다. `dryRun`의 기본값은 `false`입니다.
- `artifacty_category_suggest`: 읽기 전용입니다. `artifactIds`(최대 50개), `uncategorized: true`, `draft` 중 정확히 하나를 전달하고, 필요하면 `categoryIds`, `limit`(1~10, 기본 3), `minScore`(0~1, 기본 0.25)를 함께 전달합니다. 카테고리를 변경하지 않습니다. 결과에는 `method`(`semantic` 또는 `lexical`), `embeddings`(`{ provider, model }` 또는 `null`), `truncated`, `nextSteps`, `suggestions`가 있습니다. 각 제안에는 `artifactId`, `title`, `currentCategoryIds`, `semanticBaseline`, `noGoodMatch`와 순위가 매겨진 `candidates`가 들어 있습니다. 후보에는 `categoryId`, `name`, `path`, `scope`, `teamId`, `teamName`, `score`, `signals`, `memberCount`, `examples`가 있습니다. 아티팩트가 이미 속한 카테고리는 후보에서 제외합니다. 많은 임베딩 모델은 관련 없는 텍스트에도 높은 유사도를 내므로 `signals.semantic`은 보정한 값입니다. 이 값은 유사도가 `semanticBaseline`보다 얼마나 높은지를 나타냅니다. `semanticBaseline`은 해당 아티팩트와 저장소의 다른 아티팩트 사이 유사도의 중앙값입니다. 저장된 다른 임베딩이 5개보다 적으면 기준선을 0으로 두고 원래 유사도를 그대로 사용합니다. 아티팩트에 저장된 임베딩이 없으면 `semanticBaseline`은 `null`입니다. `draft`(`{ title, content?, tags? }`)는 아직 만들지 않은 아티팩트에 맞는 카테고리를 제안합니다. `title`은 필수(최대 500자)이고, `tags`에는 100자 이하 문자열을 최대 50개까지 넣을 수 있으며, `content`는 앞 2000자만 사용합니다. 초안에는 `artifactId: null`이고 `currentCategoryIds`가 빈 제안 하나를 반환합니다. 임베딩 제공자를 설정했고 저장소에 저장된 임베딩이 있으면, 서버는 초안(제목, 태그, 내용 일부)을 한 번 임베딩해서 기준선을 포함해 저장된 아티팩트와 같은 방식으로 비교합니다. 그렇지 않으면 제목과 태그의 겹침을 사용합니다. `nextSteps`는 에이전트에게 제안을 사람에게 보여 주고 무엇을 적용할지 묻도록 안내합니다. 또한 스스로 적용하지 말고, 팀 카테고리는 다른 사람과 공유된다는 점을 고려하라고 안내합니다.
- `artifacty_category_apply`: 쓰기 도구입니다. `{ changes: [{ categoryId, artifactId, present }], dryRun? }`로 검토를 마친 소속 변경 1~200건을 적용합니다. **`dryRun`의 기본값은 `true`**이므로, 이 값을 생략하면 아무것도 저장하지 않고 계획만 반환합니다. 에이전트는 먼저 `dryRun: true`로 호출해 계획을 사람에게 보여 주고, 사람이 승인한 뒤에만 `dryRun: false`로 다시 호출해야 합니다.

`artifacty_category_set_membership`과 `artifacty_category_apply`는 같은 형태의 결과 `{ dryRun, results, changedCount, undo }`를 반환합니다. `results`의 각 항목에는 `categoryId`, `categoryName`, `scope`, `teamId`, `artifactId`, `present`, `wasPresent`, `changed`가 있습니다. `changed: false`는 아티팩트가 이미 요청한 상태였다는 뜻입니다. `undo`에는 이번 호출을 되돌리는 변경 목록이 들어 있습니다. 적용한 변경을 되돌리려면 이 목록을 `changes`로 넣고 `dryRun: false`로 `artifacty_category_apply`를 호출하세요. 두 도구 모두 전부 적용하거나 전혀 적용하지 않습니다. 카테고리나 아티팩트 하나라도 없거나 읽을 수 없으면 `CATEGORY_NOT_FOUND` 또는 `ARTIFACT_NOT_FOUND`를 반환하고 아무것도 바꾸지 않습니다. 잘못된 인수에는 `INVALID_INPUT` 또는 `invalid_arguments`를 반환합니다. 적용된 변경마다 `category-artifact-add` 또는 `category-artifact-remove` 감사 이벤트를 기록합니다.

도구 스키마는 Artifacty 스키마 v1의 형식과 아티팩트 유형을 사용합니다. 0.x 릴리스에서는 유지보수 담당자가 선택적 속성을 추가할 수 있습니다. 기존 속성의 이름은 마이그레이션을 문서화하지 않고 변경하지 않는 것이 좋습니다.

저장소 검증 오류와 찾을 수 없음 오류에는 프로그램에서 처리할 수 있는 `code`가 포함됩니다. 관계와 댓글 오류도 여기에 해당합니다. `tools/call`은 JSON-RPC 프로토콜 오류 대신 `isError: true` 도구 결과와 `structuredContent.code`를 반환합니다. 오류 코드에는 `INVALID_RELATION`, `SELF_RELATION`, `ARTIFACT_NOT_FOUND`, `RELATION_NOT_FOUND`, `COMMENT_NOT_FOUND`, `THREAD_TOO_DEEP`, `COMMENT_TOO_LARGE`, `INVALID_REVIEW_STATUS` 등이 있습니다. 클라이언트는 오류 메시지 텍스트를 파싱하지 않고 코드를 사용할 수 있습니다.

## 인터랙티브 설명 — 0.17.0부터

이 추가 기능은 Artifacty 0.17.0부터 사용할 수 있습니다.

- `artifacty_explain`: `sourceId`, 선택적인 양의 정수 `sourceVersion`과 `title`, 구조화된 `explainer` 객체, 선택적인 `provenance`로 비공개 `explainer` 아티팩트를 만듭니다. 호출자는 원본을 읽고 아티팩트를 생성할 수 있어야 합니다. 다중 사용자 저장소에서는 개인 인증이 필요합니다. 도구가 모델을 호출하거나 설명을 생성하지는 않으며, 호출한 에이전트가 콘텐츠를 제공합니다.
- 결과에는 원본을 향한 `derived-from` 관계가 생깁니다. 버전 메타데이터에는 `explainerSourceVersion`과 `explainerSourceSha256`을 기록합니다. 원본 내용은 바뀌지 않으며 새 아티팩트에 접근할 수 있어도 원본 권한까지 생기지는 않습니다. 복사한 발췌문에는 새 아티팩트의 권한이 적용됩니다.
- MCP 프롬프트 `artifacty_explanation`에는 필수 `artifactId`와 선택적인 `goal`을 전달합니다. 원본을 읽고 원본이 뒷받침하는 주장, 해석, 가정을 구분하도록 작성 지침을 제공합니다.

전체 호출 예시, 네 가지 블록 유형과 검증 제한은 [인터랙티브 설명](interactive-explainers.md)을 참고하세요. 원본 근거 표시와 출처는 작성자의 선언이며 서버가 검증한 사실이 아닙니다.

## 컬렉션과 작성 정보 — 0.17.0부터

이 추가 기능은 Artifacty 0.17.0부터 사용할 수 있습니다.

- `artifacty_collection_create`: `title`, 선택적 `description`, `sections`로 컬렉션을 만듭니다. 각 섹션에는 `id`, `title`, `items`가 있습니다. 항목은 `artifactId`를 참조하며, `version`은 `"latest"` 또는 양의 버전 번호, `display`는 `"inline"` 또는 `"card"`입니다.
- `artifacty_collection_update`: `id`, 전체 섹션 목록, 마지막으로 읽은 `expectedVersion`으로 컬렉션의 새 버전을 만듭니다. 버전이 오래되었으면 충돌을 반환합니다. 기존 참조를 사용할 수 없다면 접근 권한을 복구하거나 `dropUnavailableReferences: true`를 명시해 새 버전에서 제거하세요. 이전 버전은 유지됩니다.
- `artifacty_get`과 아티팩트 리소스로 기존 인터페이스에서 컬렉션을 읽습니다. 컬렉션에 접근할 수 있어도 포함된 아티팩트의 권한까지 생기지 않습니다. 읽을 수 없는 참조는 반환된 컬렉션 콘텐츠에서 제외합니다.

생성, 가져오기, 업데이트, 컬렉션 도구에는 `provenance: { tool, provider, model }`을 전달할 수 있습니다. 실제 값을 사용하고 모르는 필드는 생략하세요. 서버는 요청 컨텍스트에서 사용자 정보를 가져오므로, 클라이언트의 작성 정보로 다른 사용자를 지정할 수 없습니다. `createdBy`는 최초 작성자, `version.provenance`는 선택한 버전의 작성자입니다. 아티팩트 수준의 `provenance`는 최신 버전의 정보를 나타냅니다.

stdio에서는 `initialize`에 선언한 클라이언트 이름으로 도구를 식별할 수 있습니다. 이 이름은 클라이언트의 선언이며 검증된 소프트웨어 신원은 아닙니다. 모델 식별자도 자체 신고한 값입니다. 상태를 유지하지 않는 HTTP와 브리지 요청에는 이전 초기화의 클라이언트 정보가 보존되지 않습니다. 전체 컬렉션 호출 예시와 작성 정보는 [아티팩트 정리와 작성 이력](organizing-artifacts.md)을 참고하세요.

## 리소스

정적 리소스는 다음과 같습니다.

- `artifacty://recent`: 페이지네이션과 브라우저 URL을 포함하는 최근 아티팩트의 JSON 목록입니다.
- `artifacty://schema/v1`: Artifacty 스키마 v1의 Markdown 참조 문서입니다.

리소스 템플릿은 다음과 같습니다.

- `artifacty://artifacts/{id}`: JSON 아티팩트 메타데이터, 선택한 버전, 콘텐츠, URL입니다.
- `artifacty://artifacts/{id}/raw{?version}`: 최신 버전 또는 지정한 버전의 아티팩트 원본 콘텐츠입니다.
- `artifacty://artifacts/{id}/graph`: 관계를 따라 `{id}`에서 도달할 수 있는 아티팩트를 깊이 2의 JSON 인접 목록으로 반환합니다. 형태는 `{ rootId, nodes, edges }`이며, `nodes`는 아티팩트 요약이고 각 간선은 `{ from, to, relation }`입니다.

리소스는 읽기 전용이며, 아티팩트 콘텐츠를 읽을 때 `read` 감사 이벤트를 기록할 수 있습니다.

### 구독

`resources/subscribe`는 `{ uri }`를 받습니다. URI로 `artifacty://artifacts/{id}`를 지정하면 해당 아티팩트만, `artifacty://recent`를 지정하면 모든 아티팩트를 구독합니다. 구독 중에 일치하는 변경 이벤트가 발생하면 같은 `{ uri }`와 함께 `notifications/resources/updated`를 전송합니다. `resources/unsubscribe`도 같은 `{ uri }` 형식을 받으며 알림 전송을 중단합니다.

구독 알림은 **stdio 전송**에서만 전달합니다. MCP 컨텍스트 하나가 프로세스 전체 수명 동안 유지되며 stdout으로 알림을 씁니다.

streamable-HTTP `/mcp` 전송은 POST 요청마다 상태를 유지하지 않는 JSON-RPC 컨텍스트를 만듭니다. stdio 브리지(`ARTIFACTY_MCP_MODE=bridge`)도 같은 HTTP 전송을 사용합니다. 서버가 응답을 보낸 뒤에는 푸시 알림을 보낼 연결이 남지 않습니다. 이 전송 방식들은 프로토콜 요구에 따라 `resources/subscribe`를 수락하지만 알림은 전달하지 않습니다. 클라이언트는 `artifacty_wait`로 요청 하나 안에서 시간 제한이 있는 롱 폴링을 수행하는 것이 좋습니다. 또는 `artifacty_list`로 주기적으로 조회할 수 있습니다.

## 프롬프트

프롬프트 이름은 다음과 같습니다.

- `artifacty_handoff`
- `artifacty_review`
- `artifacty_test_report`
- `artifacty_visual_qa`
- `artifacty_release_notes`
- `artifacty_categorize`

각 프롬프트는 사용자 메시지 하나를 반환합니다. 이 메시지는 검색 가능한 `artifactType`, `sourceAgent`, 태그를 포함해 아티팩트를 생성하거나 수정하도록 에이전트에 지시합니다. 프롬프트는 `artifactId`, `goal`, `scope`, `target`, `version` 같은 선택적 컨텍스트 인수를 받습니다.

`artifacty_handoff`와 `artifacty_review`는 생성·수정 호출에 `relations`를 전달하도록 추가로 지시해 Artifacty가 관계 그래프를 자동으로 구성하도록 합니다. `artifacty_handoff`는 `relations: [{ toId: <source artifact ID>, relation: "derived-from" }]`를, `artifacty_review`는 `relations: [{ toId: <reviewed artifact ID>, relation: "reviews" }]`를 권장합니다.

발견 사항이 몇 개뿐인 짧은 리뷰에서는 `artifacty_review`가 `artifacty_comment`를 권장합니다. 리뷰 판단을 기록할 때는 `artifacty_set_review_status`를 권장합니다. 긴 리뷰와 여러 파일을 대상으로 하는 리뷰는 별도의 리뷰 아티팩트를 사용합니다.

`artifacty_categorize`는 아티팩트를 만들지 않습니다. 선택적인 `artifactIds`(쉼표로 구분)와 `goal`을 받습니다. 이 프롬프트는 에이전트에게 다음 순서를 안내합니다. `artifacty_category_suggest`로 제안을 받고, 제안을 사람에게 보여 주고, `artifacty_category_apply`를 시험 실행(dry run)하고, 사람의 확인을 받은 뒤, `dryRun: false`로 최종 적용합니다. `artifactIds`를 생략하면 카테고리가 없는 아티팩트를 정리합니다. 곧 만들 아티팩트를 분류하는 방법도 안내합니다. `draft`로 `artifacty_category_suggest`를 호출하고, 사람에게 물은 뒤, 고른 카테고리를 `artifacty_create`의 `categoryIds`로 전달합니다.

## OpenAPI

OpenAPI 3.1 문서는 모든 `/api/*` HTTP 경로와 `/mcp` JSON-RPC 엔드포인트를 설명합니다. HTTP 경로에는 아티팩트, 버전, 가져오기, 감사, 관리자 백업이 포함됩니다.

- `GET /openapi.json`: 프로그램에서 처리할 수 있는 문서입니다. 인증이 필요하지 않습니다. `cache-control: no-store`로 제공하므로 실행 중인 서버의 경로 구성을 항상 반영합니다.
- `GET /docs/api`: 같은 문서에서 생성한 서버 렌더링 HTML 참조 페이지입니다. 외부 UI 번들이나 CDN에 의존하지 않습니다.
- MCP 도구 `artifacty_info`와 `artifacty doctor`는 문서 URL을 `<serverUrl>/openapi.json`으로 알립니다.

문서는 MCP 도구의 `outputSchema` 정의에 있는 JSON 스키마를 사용합니다(`src/lib/schemas.js` 참조). 따라서 HTTP API와 MCP 도구는 같은 아티팩트 요약, 전체 아티팩트 레코드, 버전, 감사 이벤트, 관계 항목을 사용합니다. 오류 형식도 `{ error, code?, details? }`로 같습니다. `test/openapi.test.js`는 문서의 경로 테이블과 `src/server.js`의 요청 분기가 일치하는지 검증합니다.

## 호환성 참고 사항

### 프로토콜 버전 호환성 표

| 클라이언트가 요청한 `protocolVersion` | 서버 동작 |
| --- | --- |
| `2025-11-25` | 같은 값을 반환합니다. 도구 인자가 잘못되면 JSON-RPC 오류 대신 도구 오류(`isError: true`, `structuredContent.code: "invalid_arguments"`)를 반환하므로, 모델이 호출을 고칠 수 있습니다. 알 수 없는 도구 이름은 여전히 JSON-RPC 오류입니다. |
| `2025-06-18` | 같은 값을 반환하며, 동작도 같습니다. |
| 그 외의 값(이전 버전, 또는 이 서버가 구현하지 않은 `2026-07-28` 같은 새 버전) | 연결을 거부하는 대신 `initialize` 응답에서 `2025-11-25`로 대체합니다. 이를 통해 서버가 모르는 버전의 클라이언트도 사용할 수 있는 세션을 받습니다. |

HTTP `/mcp`는 `Origin` 헤더가 서버 자신의 출처도 아니고 `ARTIFACTY_MCP_ALLOWED_ORIGINS`(쉼표로 구분)에도 없으면 `403`과 `code: "MCP_ORIGIN_FORBIDDEN"`으로 거부합니다. 에이전트와 CLI 클라이언트는 `Origin`을 보내지 않으므로 영향이 없습니다. 로컬 MCP 인스펙터처럼 브라우저에서 동작하는 도구를 쓰려면 그 출처를 목록에 넣으세요.

`tools/list`는 `structuredContent`를 반환하는 모든 도구에 `outputSchema`를 제공합니다. 스키마는 앞에서 설명한 공유 스키마 테이블에서 생성합니다.

- 로컬 stdio가 기본값입니다. `artifacty serve --mcp-http`로 중앙 HTTP 엔드포인트를 활성화하고, `artifacty install <agent> --mcp-url http://host:8787/mcp --api-token <token>`으로 브리지 모드를 설치하세요.
- 중앙 서버에서는 `/account`에서 만든 개인 토큰을 사용하세요. 생성된 아티팩트의 `publisherId`에 토큰 소유자의 이메일이 포함되고, 감사 로그의 `actor`에도 같은 사용자가 기록됩니다.
- 원격 MCP는 bearer 또는 헤더 토큰 인증을 사용합니다. 개인 토큰은 `read`, `write`, `admin` 범위를 지원합니다. OAuth는 지원하지 않습니다.
- 바이너리 미디어 리소스는 MCP를 통해 저장된 base64 텍스트를 반환합니다. 브라우저의 `/raw`는 독립적인 `image`와 `video` 아티팩트를 바이트로 디코딩합니다.
- 클라이언트마다 리소스와 프롬프트를 표시하는 방식이 다를 수 있습니다. 도구는 Claude, Codex, Gemini, Copilot, Cursor 전반에서 가장 널리 지원되는 연동 방식입니다.
