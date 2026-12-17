export const PINNED_SANDBOX_IMAGES = Object.freeze({
  python:
    "python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64",
  javascript:
    "node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070",
  cppCompile:
    "gcc:13-bookworm@sha256:923dc680fad02d5dd652b722bd0db26a616aa017d6674389bcaa6141c2e0e872",
  cppRun:
    "debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e",
} as const);

export type PinnedSandboxImage =
  (typeof PINNED_SANDBOX_IMAGES)[keyof typeof PINNED_SANDBOX_IMAGES];
