<a id="security-policy"></a>

# 보안 정책

[English](SECURITY.md) | 한국어

<!-- 번역 기준: 9e73a9f -->
<!-- 문장·의미 대조: 2026-12-16, 영문 동시 개정본 기준 -->

<a id="supported-versions"></a>

## 지원 버전

Artifacty는 아직 1.0 이전 버전입니다. 프로젝트는 가장 최근에 배포한 마이너 릴리스에 보안 수정을 제공합니다. 보안 문제가 의심되면 신고 전에 `artifacty`를 최신 버전으로 업데이트하세요.

<a id="reporting-a-vulnerability"></a>

## 취약점 신고

[GitHub에서 취약점을 비공개로 신고하세요](https://github.com/raeseoklee/artifacty/security/advisories/new).
수정 버전이나 완화 방법이 나올 때까지 신고 내용을 공개하지 마세요.
신고 양식을 사용할 수 없으면 [GitHub 이슈](https://github.com/raeseoklee/artifacty/issues/new)에서
비공개 연락 방법만 요청하세요. 공개 이슈에는 취약점의 세부 내용을 쓰지 마세요.
비공개 신고에서도 비밀번호와 토큰, 비공개 아티팩트, 민감한 네트워크 정보는 제외하세요.

다음 정보를 포함하세요.

- Artifacty 버전과 설치 방법.
- Node.js 버전과 운영체제.
- HTTP 서버를 localhost 전용으로 실행했는지, LAN/팀 모드로 실행했는지, 프록시 뒤에서 실행했는지 여부.
- `ARTIFACTY_API_TOKEN`과 `ARTIFACTY_ENABLE_REACT_RENDERER` 설정 여부.
- 민감하지 않은 샘플 콘텐츠를 사용한 재현 절차.

<a id="security-model"></a>

## 보안 모델

Artifacty는 로컬 사용을 우선으로 설계했습니다. HTTP 서버는 기본적으로 `127.0.0.1`에 바인딩합니다. 루프백 이외의 주소에 바인딩하려면 `ARTIFACTY_SHARE_MODE=lan|team`과 API 토큰을 설정해야 합니다.

Artifacty는 아티팩트 콘텐츠를 신뢰할 수 없는 데이터로 취급합니다.

- HTML, SVG, Mermaid, React는 샌드박스 프레임에서 렌더링합니다. 각 프레임에는 범위가 제한된 콘텐츠 보안 정책(CSP)을 적용합니다.
- `ARTIFACTY_ENABLE_REACT_RENDERER=true`를 설정하지 않으면 React를 실행하지 않습니다.
- 원본 콘텐츠에는 스크립트를 차단하는 `sandbox` 콘텐츠 보안 정책을 붙여 제공합니다. 원본 HTML은 `text/plain` 소스로 반환합니다.
- 데이터를 변경하는 브라우저 경로는 이 서버와 스킴, 호스트, 포트가 모두 같은 출처의 요청만 허용합니다. 같은 컴퓨터라도 포트가 다른 페이지는 다른 출처입니다.
- 모든 요청은 허용된 호스트 이름을 사용해야 합니다. 기본적으로 IP 주소, `localhost`, 바인딩 호스트, `ARTIFACTY_URL`의 호스트를 허용합니다. `ARTIFACTY_ALLOWED_HOSTS`로 이름을 추가할 수 있습니다. 그 밖의 이름에는 `HOST_NOT_ALLOWED`와 함께 `403`을 반환합니다.
- `ARTIFACTY_API_TOKEN`을 설정했고 사용자 계정이 없으면 첫 관리자를 만들거나 브라우저 페이지를 열 때 그 토큰이 필요합니다.
- API 토큰을 검사할 때는 다이제스트를 상수 시간 방식으로 비교합니다.
- 저장 전에 콘텐츠에서 일반적인 API 키와 개인 키를 탐지합니다. 번들 아티팩트의 base64 데이터는 디코딩한 내용도 검사합니다. 탐지된 콘텐츠는 `--allow-secrets` 옵션, `allowSecrets` 입력 플래그, `ARTIFACTY_ALLOW_SECRETS=true` 중 하나로만 저장할 수 있으며, 아티팩트 메타데이터로는 허용할 수 없습니다.

관리자는 사이트 접근 모드를 공개 또는 비공개로 선택할 수 있습니다. 비공개 모드에는 개인 계정이 필요합니다. 아티팩트에는 소유자, 관리자, 사용자 또는 팀 단위로 권한을 부여받은 사용자만 접근할 수 있습니다. 부여할 수 있는 권한은 읽기, 댓글 작성, 편집입니다. 토큰 범위는 API와 MCP 작업을 추가로 제한합니다.

관리자는 IP 주소 또는 CIDR 대역으로 HTTP 접근을 제한할 수도 있습니다. Artifacty는 TCP 연결 상대의 주소를 검사합니다. 연결 상대가 `ARTIFACTY_TRUSTED_PROXIES`에 있으면 `X-Forwarded-For`의 클라이언트 주소를 대신 검사합니다. 이 신뢰 프록시가 보낸 `X-Forwarded-Proto`와 `X-Forwarded-Host`는 브라우저 출처 검사에도 사용합니다. 이 설정이 없으면 전달 헤더를 무시합니다. 비공개 모드에서 공개 공유 링크를 사용하려면 관리자가 명시적으로 허용해야 합니다.

Artifacty는 TLS 연결을 직접 처리하지 않으며, 원격 OAuth나 호스팅된 동기화 서비스도 제공하지 않습니다. 서버를 공개 인터넷에 직접 노출하지 마세요.

<a id="supply-chain"></a>

## 공급망

GitHub Actions는 npm Trusted Publishing OIDC를 통해 npm 릴리스를 배포합니다. 릴리스 워크플로는 배포 전에 지원하는 Node 버전에서 린트, 테스트, 스모크 검사를 실행합니다.

운영 지침은 [위협 모델](docs/ko/threat-model.md)과 [네트워크 공유](docs/ko/network-sharing.md)를 참고하세요.
