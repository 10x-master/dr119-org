# Dr.119 (dr119.org) 프로젝트 최우선 지침 (GEMINI.md)

이 프로젝트에서 모든 작업을 시작하기 전에 아래 두 파일을 반드시 먼저 확인하고 준수한다.

1. **영구 약속 규칙**: `.agents/rules/dr119-promise-rules.md` (`trigger: always_on`)
2. **요구사항·결함 전수 추적표**: `REQUIREMENTS_TRACKER.md`

## 핵심 강제 규칙 요약
- **화면·로컬(`localStorage`)만 만든 상태를 절대 "완료"로 보고하지 않는다.**
- **Supabase 실서버 저장/조회 + 관리자 확인 + 실데이터 왕복 검증 + GitHub Actions `completed / success` 확인 전에는 완료라 표기하지 않는다.**
- **명령 실행 전이거나 실제 화면에 뜬 것을 확인하지 못한 상태에서 절대 "열었다·띄웠다"고 보고하지 않는다.**
- **대표님 승인 없이 임의로 코드를 수정하지 않는다.**
