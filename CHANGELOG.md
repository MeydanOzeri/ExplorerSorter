## [1.0.12](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.11...v1.0.12) (2026-12-29)

### Bug Fixes

* preserve the active VS Code view while sorting files ([#48](https://github.com/MeydanOzeri/ExplorerSorter/issues/48)) ([e15c659](https://github.com/MeydanOzeri/ExplorerSorter/commit/e15c6598aba6feb5502b63a75b19dd59a317a0cc))

## [1.0.11](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.10...v1.0.11) (2026-12-25)

### Bug Fixes

* keep edited files visible to Git and incremental builds ([#46](https://github.com/MeydanOzeri/ExplorerSorter/issues/46)) ([fe9da0c](https://github.com/MeydanOzeri/ExplorerSorter/commit/fe9da0c9f0c3c1860e7fbe1ec84ee1d3dfa8367d))

## [1.0.10](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.9...v1.0.10) (2026-12-20)

### Bug Fixes

* keep nested Explorer ordering stable when files disappear ([#43](https://github.com/MeydanOzeri/ExplorerSorter/issues/43)) ([e4a034e](https://github.com/MeydanOzeri/ExplorerSorter/commit/e4a034e2a0fccabce7ae9406cdfd169969371646))

## [1.0.9](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.8...v1.0.9) (2026-04-13)

### Bug Fixes

* avoid replaying queued paths after running sorts ([#19](https://github.com/MeydanOzeri/ExplorerSorter/issues/19)) ([76ec87c](https://github.com/MeydanOzeri/ExplorerSorter/commit/76ec87cfa5b746f8a9c2662c7eb09bbbabbfa468))

## [1.0.8](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.7...v1.0.8) (2026-04-13)

### Bug Fixes

* restore watcher mtimes immediately during running sorts ([#18](https://github.com/MeydanOzeri/ExplorerSorter/issues/18)) ([7034de9](https://github.com/MeydanOzeri/ExplorerSorter/commit/7034de9a8538867a17d057f9ddf5afbd686c9c0e))

## [1.0.7](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.6...v1.0.7) (2026-04-11)

### Bug Fixes

* restore all queued external mtime changes during running sorts ([#17](https://github.com/MeydanOzeri/ExplorerSorter/issues/17)) ([fbe1ad9](https://github.com/MeydanOzeri/ExplorerSorter/commit/fbe1ad9997545744612d36915549468d5200e212))

## [1.0.6](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.5...v1.0.6) (2026-03-25)

### Bug Fixes

* react to external workspace changes
  ([#14](https://github.com/MeydanOzeri/ExplorerSorter/issues/14))
  ([284bcac](https://github.com/MeydanOzeri/ExplorerSorter/commit/284bcac8da01df48c119161314843d7dd2e24664)),
  closes [#13](https://github.com/MeydanOzeri/ExplorerSorter/issues/13)

## [1.0.5](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.4...v1.0.5) (2026-03-16)

### Bug Fixes

* restore cached mtimes up the workspace hierarchy ([#10](https://github.com/MeydanOzeri/ExplorerSorter/issues/10)) ([d692e02](https://github.com/MeydanOzeri/ExplorerSorter/commit/d692e02007e4533c033ae6b6a95fa7cb38db65bf))

## [1.0.4](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.3...v1.0.4) (2026-03-11)

### Bug Fixes

* improve marketplace presentation ([#8](https://github.com/MeydanOzeri/ExplorerSorter/issues/8)) ([f145ed1](https://github.com/MeydanOzeri/ExplorerSorter/commit/f145ed1b4b9f4896271e259057d55034a61e2646))

## [1.0.3](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.2...v1.0.3) (2026-03-10)

### Bug Fixes

* prioritize child order rules over parent rules ([#7](https://github.com/MeydanOzeri/ExplorerSorter/issues/7)) ([ba6d20d](https://github.com/MeydanOzeri/ExplorerSorter/commit/ba6d20dbf8699a59b86878cd780a95c64357d09c))

## [1.0.2](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.1...v1.0.2) (2026-03-10)

### Bug Fixes

* add marketplace icon and license note ([#6](https://github.com/MeydanOzeri/ExplorerSorter/issues/6)) ([c4c7548](https://github.com/MeydanOzeri/ExplorerSorter/commit/c4c7548c40e4ba8226c61e4df79ff029ef1353f7))

## [1.0.1](https://github.com/MeydanOzeri/ExplorerSorter/compare/v1.0.0...v1.0.1) (2026-03-10)

### Bug Fixes

* broaden vscode compatibility and trim package ([#4](https://github.com/MeydanOzeri/ExplorerSorter/issues/4)) ([6abdc8d](https://github.com/MeydanOzeri/ExplorerSorter/commit/6abdc8d4e3b6a3da747d85c2f171c9af04a979b9))

## 1.0.0 (2026-03-10)

### Features

* initial release ([#2](https://github.com/MeydanOzeri/ExplorerSorter/issues/2)) ([33b8628](https://github.com/MeydanOzeri/ExplorerSorter/commit/33b8628872d7e61675bce3c0495b09132b8391e4))

### Bug Fixes

* install vsce in release workflow ([1d4e671](https://github.com/MeydanOzeri/ExplorerSorter/commit/1d4e6711fef5743533b3f91117c0ff449de2e609))
* use correct vsce release commands ([d3e5fab](https://github.com/MeydanOzeri/ExplorerSorter/commit/d3e5fab0dc13c260e4ee0035c5c349fb000be4e7))
* use npm plugin for release versioning ([8051006](https://github.com/MeydanOzeri/ExplorerSorter/commit/80510060e6aed9a63ba2edbb1485b29a8aa97b98))
