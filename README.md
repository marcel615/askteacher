# Ask-Teacher

Spring Boot API, React 웹 앱, 공식 명세를 한 저장소에서 관리합니다.

| 경로 | 내용 |
| --- | --- |
| [backend/](backend/) | Java 17, Spring Boot, Gradle Wrapper, 개발용 Compose |
| [frontend/](frontend/) | React, TypeScript, Vite, npm 잠금 파일 |
| [specs/](specs/) | [요구사항](specs/requirements.md), [OpenAPI](specs/openapi.yaml), [인증·세션](specs/auth-policy.md), [ERD](specs/schema.dbml), [UI 명세](specs/ui-spec.md) |
| [docs/](docs/) | 공통 개발·검증 안내와 작업 기록 |

## 로컬 개발

백엔드는 `backend/`에서 `.env.example`을 참고해 `.env`를 준비하고 `docker compose up -d`로 PostgreSQL과 Redis를 시작합니다. 같은 디렉터리에서 `./gradlew bootRun`을 실행합니다. Windows에서는 `.\gradlew.bat bootRun`을 사용합니다. Compose 볼륨과 첨부 디렉터리 위치는 [백엔드 안내](backend/README.md)를 참고합니다.

별도 터미널의 `frontend/`에서 Node 26으로 `npm ci`, `npm run dev`를 실행합니다. 웹은 `http://localhost:5173`, API는 `http://localhost:8080/api`를 사용합니다.

## 빌드와 테스트

- Backend는 격리 Redis 7을 `127.0.0.1:16379`에 연결하고 `backend/`에서 `./gradlew check bootJar`를 실행합니다. Windows에서는 `.\gradlew.bat check bootJar`를 사용합니다. 별도 포트는 `TEST_REDIS_PORT`로 지정합니다.
- Frontend는 `frontend/`에서 `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`를 실행합니다.
- HTTP 연동 테스트는 별도 테스트 DB, Redis 및 임시 업로드 경로를 사용하는 백엔드를 띄운 뒤 `ASK14_BACKEND_URL=http://127.0.0.1:18080/api`로 `npm test`를 실행합니다. Redis 장애 검증에는 `ASK14_REDIS_CONTAINER=askteacher-ask14-link-redis`, 전용 Redis 포트 16379, 백엔드의 `spring.data.redis.timeout`과 `spring.data.redis.connect-timeout` 500ms 설정이 필요합니다.
- [CI](.github/workflows/ci.yml)는 `main`, `develop`의 PR과 push에서 Spring JAR, JaCoCo XML, React `dist`를 빌드·저장합니다. `CODECOV_TOKEN`을 등록하면 JaCoCo XML을 Codecov에도 올립니다.

## 격리된 실행 검증

Java 17(`JAVA_HOME` 또는 PATH), Node 26 및 로컬 Docker가 필요합니다. `frontend/`에서 실행합니다.

```sh
npm ci
npx playwright install chromium
npm run verify:runtime
```

현재 Spring Boot JAR를 빌드하고 PostgreSQL 17·Redis 7, Spring Boot, Vite, Chromium을 실행합니다. 앱과 서비스는 루프백 포트를 사용합니다. 검증용 설정·임시 DB·Redis·업로드 디렉터리와 가상 계정을 매번 새로 사용합니다. 개발 Compose, 볼륨 및 `.env`는 사용하지 않습니다.

보호 화면의 로그인 이동, 로그인과 HttpOnly 쿠키, 게시글 작성·조회, 익명 및 비작성자 삭제 거절, 작성자 삭제를 확인합니다. 조회 응답과 PostgreSQL의 작성자·본문·논리 삭제 상태를 대조합니다. 실행 단계와 HTTP 상태·저장 상태를 기록한 `observations.json`과 가상 게시글 제목의 `post-heading.png`는 콘솔에 표시된 시스템 임시 디렉터리에 남습니다. 원본 응답 본문, 쿠키, 비밀번호, 브라우저 추적은 수집하지 않습니다.

검증이나 자원 정리에 실패하면 명령은 오류로 종료합니다. 강제 종료 후 컨테이너가 남았다면 이번 실행에서 생성된 `askverify-<실행 ID>-` 컨테이너를 확인하고 해당 컨테이너만 `docker rm --force --volumes <컨테이너 ID>`로 정리합니다. 기존 H2·Redis 회귀 검사 및 GitHub CI와 별도로 실행합니다.

## 구조적 품질 검사

- Backend의 `check`는 기존 테스트와 ArchUnit, 프로덕션 Java Checkstyle을 실행합니다. 컨트롤러는 저장소·엔티티에 직접 의존할 수 없고 서비스·저장소는 컨트롤러에 의존할 수 없습니다. 엔티티는 서비스·저장소·웹·DTO 계층과 분리합니다. Checkstyle은 와일드카드 import와 `equals` 구현의 `hashCode` 누락을 검사합니다.
- Frontend의 `npm run lint`는 경고도 실패로 처리합니다. ESLint는 API·세션·공유 타입/유틸에서 UI로 향하는 정적 import·재내보내기를 제한합니다. 페이지·컴포넌트·라우트와 인증 UI에서는 raw Axios 클라이언트, 브라우저의 fetch·XMLHttpRequest 대신 기능별 API 또는 세션 API를 사용합니다. Axios 오류 판별과 타입 참조는 허용됩니다. 모듈 경로 검사는 정적 import·재내보내기에 적용합니다.

## 작업 기록

기능의 완료 조건에 필요한 명세·Backend·Frontend 변경을 같은 Task와 PR에서 처리합니다. 공식 명세는 승인 후 같은 PR에 반영합니다. 새 PR에는 해당 [Jira ASK](https://marcel615.atlassian.net/browse/ASK) 이슈 키를 포함합니다. 현재 운영 방식은 [프로젝트 안내](https://marcel615.atlassian.net/wiki/spaces/ASK/pages/491521)에서 찾을 수 있습니다. 기획과 계약 논의는 [Confluence 기능 기획](https://marcel615.atlassian.net/wiki/spaces/ASK/pages/753692), [공통 계약 변경](https://marcel615.atlassian.net/wiki/spaces/ASK/pages/983042)에서 확인합니다. [작업 로그](docs/current-work-log.md)와 [기존 개발 일지](docs/devlog/)는 `docs/`에서 조회합니다.

AI-DLC는 [루트 설정](ai-dlc.yaml)과 [현재 작업 기록](docs/current-task.md)을 사용합니다. 작업 브랜치의 기준과 PR 대상은 GitHub 기본 브랜치인 `develop`입니다.
