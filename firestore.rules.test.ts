/**
 * Phase 0 Security TDD Specification for ETHLab Firestore Rules.
 * Verifies all "Dirty Dozen" adversarial payloads are rejected with PERMISSION_DENIED.
 *
 * Run with Firebase Emulator Suite (`@firebase/rules-unit-testing`) when emulator is available.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Profile Read',
    auth: null,
    operation: 'get',
    path: '/users/user_alice',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-User PII Snooping',
    auth: { uid: 'user_bob', email: 'bob@gmail.com', email_verified: true },
    operation: 'get',
    path: '/users/user_alice',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'User Collection Enumeration',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: true },
    operation: 'list',
    path: '/users',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified Email Write',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: false },
    operation: 'create',
    path: '/users/user_alice',
    payload: {
      uid: 'user_alice',
      email: 'alice@gmail.com',
      displayName: 'Alice',
      photoURL: '',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow Ghost Field Injection on Profile Create',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: true },
    operation: 'create',
    path: '/users/user_alice',
    payload: {
      uid: 'user_alice',
      email: 'alice@gmail.com',
      displayName: 'Alice',
      photoURL: '',
      isAdmin: true,
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Orphaned Script Create Without Parent User Doc',
    auth: { uid: 'user_ghost', email: 'ghost@gmail.com', email_verified: true },
    operation: 'create',
    path: '/users/user_ghost/scripts/script_1',
    payload: {
      ownerId: 'user_ghost',
      name: 'Orphan Strategy',
      description: '',
      code: '//@version=5\nstrategy("x")',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Owner Identity Spoofing on Script Create',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: true },
    operation: 'create',
    path: '/users/user_alice/scripts/script_spoof',
    payload: {
      ownerId: 'user_bob',
      name: 'Spoofed',
      description: '',
      code: '//@version=5\nstrategy("x")',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Path ID Poisoning Attack',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: true },
    operation: 'create',
    path: '/users/user_alice/scripts/bad$id..with.invalid!chars',
    payload: {
      ownerId: 'user_alice',
      name: 'Poison',
      description: '',
      code: '//@version=5\nstrategy("x")',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client Timestamp Forgery',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: true },
    operation: 'create',
    path: '/users/user_alice/scripts/script_time',
    payload: {
      ownerId: 'user_alice',
      name: 'Forged Time',
      description: '',
      code: '//@version=5\nstrategy("x")',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable Field Tampering (createdAt / ownerId)',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: true },
    operation: 'update',
    path: '/users/user_alice/scripts/script_1',
    payload: {
      ownerId: 'user_bob',
      name: 'Tampered',
      description: '',
      code: '//@version=5\nstrategy("x")',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value Poisoning on Allowed Script Name Field',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: true },
    operation: 'update',
    path: '/users/user_alice/scripts/script_1',
    payload: {
      name: 'X'.repeat(500),
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Cross-User Script Collection Listing',
    auth: { uid: 'user_bob', email: 'bob@gmail.com', email_verified: true },
    operation: 'list',
    path: '/users/user_alice/scripts',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Language Enum Value Poisoning on Profile Update',
    auth: { uid: 'user_alice', email: 'alice@gmail.com', email_verified: true },
    operation: 'update',
    path: '/users/user_alice',
    payload: {
      language: 'invalid_lang_payload',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
];
