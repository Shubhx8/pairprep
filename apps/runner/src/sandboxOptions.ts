import { RUN_CPP_COMPILE_MEMORY_MB, RUN_MEMORY_MB } from "@pairprep/shared";
import type { PinnedSandboxImage } from "./images.js";

function deepFreeze<T>(obj: T): Readonly<T> {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const value of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(value);
    }
  }
  return obj;
}

export interface DockerCreateContainerSpec {
  readonly Image: PinnedSandboxImage;
  readonly Cmd: readonly string[];
  readonly WorkingDir: "/work";
  readonly User: "10001:10001";
  readonly NetworkDisabled: true;
  readonly AttachStdin: false;
  readonly AttachStdout: true;
  readonly AttachStderr: true;
  readonly OpenStdin: false;
  readonly Tty: false;
  readonly Volumes: { readonly "/work": Record<string, never> };
  readonly Labels: { readonly pairprep: "sandbox" };
  readonly HostConfig: {
    readonly Memory: number;
    readonly MemorySwap: number;
    readonly NanoCpus: 500000000;
    readonly CpuShares: 256;
    readonly PidsLimit: 64;
    readonly NetworkMode: "none";
    readonly ReadonlyRootfs: true;
    readonly Tmpfs: { readonly "/tmp": string };
    readonly CapDrop: readonly ["ALL"];
    readonly SecurityOpt: readonly ["no-new-privileges:true"];
    readonly OomScoreAdj: 1000;
    readonly LogConfig: { readonly Type: "none" };
    readonly AutoRemove: false;
  };
}

export const SANDBOX_SECURITY_OPTIONS = deepFreeze({
  WorkingDir: "/work" as const,
  User: "10001:10001" as const,
  NetworkDisabled: true as const,
  AttachStdin: false as const,
  AttachStdout: true as const,
  AttachStderr: true as const,
  OpenStdin: false as const,
  Tty: false as const,
  Volumes: { "/work": {} as Record<string, never> } as const,
  Labels: { pairprep: "sandbox" as const } as const,
  HostConfigBase: {
    NanoCpus: 500_000_000 as const,
    CpuShares: 256 as const,
    PidsLimit: 64 as const,
    NetworkMode: "none" as const,
    ReadonlyRootfs: true as const,
    CapDrop: ["ALL"] as const,
    SecurityOpt: ["no-new-privileges:true"] as const,
    OomScoreAdj: 1000 as const,
    LogConfig: { Type: "none" as const } as const,
    AutoRemove: false as const,
  },
  Profiles: {
    execution: {
      memoryMb: RUN_MEMORY_MB,
      Memory: RUN_MEMORY_MB * 1024 * 1024,
      MemorySwap: RUN_MEMORY_MB * 1024 * 1024,
      Tmpfs: { "/tmp": "rw,noexec,nosuid,nodev,size=16m" } as const,
    },
    cpp_compile: {
      memoryMb: RUN_CPP_COMPILE_MEMORY_MB,
      Memory: RUN_CPP_COMPILE_MEMORY_MB * 1024 * 1024,
      MemorySwap: RUN_CPP_COMPILE_MEMORY_MB * 1024 * 1024,
      Tmpfs: { "/tmp": "rw,noexec,nosuid,nodev,size=32m" } as const,
    },
  },
});

export type SandboxProfileName = keyof typeof SANDBOX_SECURITY_OPTIONS.Profiles;

/**
 * Builds an immutable container creation payload strictly from frozen constants.
 * Caller/request fields have zero path into HostConfig, labels, user, or network settings.
 */
export function buildSandboxContainerSpec(
  profileName: SandboxProfileName,
  image: PinnedSandboxImage,
  cmd: readonly string[]
): DockerCreateContainerSpec {
  const profile = SANDBOX_SECURITY_OPTIONS.Profiles[profileName];
  return deepFreeze({
    Image: image,
    Cmd: [...cmd],
    WorkingDir: SANDBOX_SECURITY_OPTIONS.WorkingDir,
    User: SANDBOX_SECURITY_OPTIONS.User,
    NetworkDisabled: SANDBOX_SECURITY_OPTIONS.NetworkDisabled,
    AttachStdin: SANDBOX_SECURITY_OPTIONS.AttachStdin,
    AttachStdout: SANDBOX_SECURITY_OPTIONS.AttachStdout,
    AttachStderr: SANDBOX_SECURITY_OPTIONS.AttachStderr,
    OpenStdin: SANDBOX_SECURITY_OPTIONS.OpenStdin,
    Tty: SANDBOX_SECURITY_OPTIONS.Tty,
    Volumes: SANDBOX_SECURITY_OPTIONS.Volumes,
    Labels: SANDBOX_SECURITY_OPTIONS.Labels,
    HostConfig: {
      Memory: profile.Memory,
      MemorySwap: profile.MemorySwap,
      NanoCpus: SANDBOX_SECURITY_OPTIONS.HostConfigBase.NanoCpus,
      CpuShares: SANDBOX_SECURITY_OPTIONS.HostConfigBase.CpuShares,
      PidsLimit: SANDBOX_SECURITY_OPTIONS.HostConfigBase.PidsLimit,
      NetworkMode: SANDBOX_SECURITY_OPTIONS.HostConfigBase.NetworkMode,
      ReadonlyRootfs: SANDBOX_SECURITY_OPTIONS.HostConfigBase.ReadonlyRootfs,
      Tmpfs: profile.Tmpfs,
      CapDrop: SANDBOX_SECURITY_OPTIONS.HostConfigBase.CapDrop,
      SecurityOpt: SANDBOX_SECURITY_OPTIONS.HostConfigBase.SecurityOpt,
      OomScoreAdj: SANDBOX_SECURITY_OPTIONS.HostConfigBase.OomScoreAdj,
      LogConfig: SANDBOX_SECURITY_OPTIONS.HostConfigBase.LogConfig,
      AutoRemove: SANDBOX_SECURITY_OPTIONS.HostConfigBase.AutoRemove,
    },
  });
}
