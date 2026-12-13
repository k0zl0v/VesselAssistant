/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Commit the bundle was built from: `VITE_GIT_SHA` of the build, or `git rev-parse` in `vite.config.ts`. */
  readonly VITE_GIT_SHA?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
