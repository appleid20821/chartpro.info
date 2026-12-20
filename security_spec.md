# Security Specification — ETHLab Per-User Pine Script & Workspace Persistence

## 1. Data Invariants
1. **Strict Owner & Verified Identity**: Every read and write requires `request.auth != null` and `request.auth.token.email_verified == true`. No anonymous or unverified access is permitted.
2. **PII Isolation**: `/users/{userId}` contains `email` and profile PII. Only the matching authenticated owner (`request.auth.uid == userId`) can `get`, `create`, or `update` their own profile. Collection `list` on `/users` is explicitly forbidden (`allow list: if false`).
3. **Master Gate Relational Sync**: Every subcollection document under `/users/{userId}/scripts/{scriptId}` and `/users/{userId}/workspace/{workspaceId}` MUST verify that the parent `/users/{userId}` document exists (`exists(/databases/$(database)/documents/users/$(userId))`) and that `ownerId == request.auth.uid == userId`.
4. **Path ID Hardening**: All single-document path IDs (`userId`, `scriptId`, `workspaceId`) must match `^[a-zA-Z0-9_\-]+$` and be `<= 128` characters.
5. **Strict Schema & No Shadow Fields**: Every `create` checks both `keys().hasAll(...)` and `keys().hasOnly(...)`. Every `update` validates the full entity via `isValid[Entity](incoming())` and strictly restricts `affectedKeys().hasOnly(...)` per action.
6. **Immutable Ownership & Temporal Integrity**: `uid`, `ownerId`, and `createdAt` are strictly immutable after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
7. **Volumetric Bounds**: Every string field enforces strict `.size()` limits (`name <= 80`, `description <= 300`, `code <= 100000`, `draftScript <= 100000`, `email <= 254`, `displayName <= 120`, `photoURL <= 500`), preventing denial-of-wallet payloads.

## 2. The "Dirty Dozen" Adversarial Payloads (All MUST Return `PERMISSION_DENIED`)
1. **Unauthenticated Profile Read**: Unauthenticated client calls `get(/users/alice)` -> DENIED.
2. **Cross-User PII Snooping**: Authenticated `bob` calls `get(/users/alice)` -> DENIED.
3. **User Enumeration (Blanket List)**: Authenticated `alice` calls `list(/users)` -> DENIED.
4. **Unverified Email Spoofing**: Authenticated `alice` with `email_verified: false` attempts `create(/users/alice)` -> DENIED.
5. **Shadow / Ghost Field Injection (Create)**: `alice` creates `/users/alice` with extra ghost field `isAdmin: true` -> DENIED.
6. **Orphaned Subcollection Write**: `alice` creates `/users/alice/scripts/s1` when parent `/users/alice` does not exist -> DENIED.
7. **Owner Identity Spoofing**: `alice` creates `/users/alice/scripts/s1` with `ownerId: "bob"` -> DENIED.
8. **ID Poisoning Attack**: `alice` creates `/users/alice/scripts/bad$id..with.1500chars` -> DENIED.
9. **Client Timestamp Forgery**: `alice` creates `/users/alice/scripts/s1` with backdated `createdAt` != `request.time` -> DENIED.
10. **Immutable Field Tampering**: `alice` updates `/users/alice/scripts/s1` attempting to alter `createdAt` or `ownerId` -> DENIED.
11. **Value Poisoning on Allowed Update Field**: `alice` updates `/users/alice/scripts/s1` setting `name` to a 500-char string or boolean -> DENIED.
12. **Cross-User Script Listing**: Authenticated `bob` calls `list(/users/alice/scripts)` -> DENIED.
13. **Language Enum Value Poisoning**: Authenticated `alice` updates `/users/user_alice` setting `language` to an invalid string -> DENIED.
