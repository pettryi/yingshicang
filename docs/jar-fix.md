# jar 治理与死 jar 修复

订阅里的 `jar` 是 TVBox / 影视仓的爬虫容器（dex）。csp 站能不能起来，取决于 jar 里是否存在
`com.github.catvod.spider.<类>`，类名对不上等于白给。所以本项目对 jar 只做三件事，判据都是**类名**而不是文件名。

## 1. md5 pin 治理（`src/jargovern.ts`）

- 预收集所有 `url;md5;xxx`，建 url → md5 表
- 没带 pin 的同名 jar 补上 pin（统一/继承），客户端靠 md5 判断要不要重新下载
- http 且无 pin 的 jar 可选剔除（`jarDropHttpNoPin`，默认关：剔了会丢站）

## 2. 死 jar 定向修复（`src/jarfix.ts`，`jarFix` 默认开）

只对**下载不到、或只有明文 http** 的 jar 动手，能下载且已是 https 的一律保持原样：

1. 把每个 jar 的 `classes.dex` 拆出来，扫出所有 `com/github/catvod/spider/*` 类，落到 `.cache/jar-classes.json`（默认 7 天有效期）
2. 原 jar 不可达时，找一个**可达 + 裸 https + dex 里真带该类**的 jar 顶上去，写成 `新地址;md5;<新 md5>`
3. 候选优先级：被更多站点依赖的 jar（兼容性更可信）→ 体积更小
4. 代理地址（ghproxy / jsDelivr）与明文 http 一律不当替代品
5. 找不到同类名就原样保留，记入 `jars.fix.unresolved`，不瞎换
6. 类名只差大小写时，仅当「唯一一个 jar、且里面只有一种写法」才采用，并把站点 `api` 的大小写一起对齐
7. 明文 http 的 jar，若同一文件的 https 能通就升级 scheme（Android 9+ 默认禁 cleartext），不改内容
8. `js_` / `py_` 站不靠 jar 装载，完全不参与替换

相关选项：

```yaml
options:
  jarFix: true        # 开关
  jarFixLimit: 120    # 单次最多新建多少条类索引（0=不限），控制首轮成本
  jarFixTtlDays: 7    # 索引缓存有效期
```

结果写在 `status.json` 的 `jars.fix` 与 `jars.fixedSamples`，Actions 摘要里也会列前 5 条。

## 3. 镜像兜底（`.github/workflows/jar-mirror.yml`）

把订阅引用的外部 jar 拉到仓库 `jar/`（文件名带 md5 前 8 位），索引 `jar/index.json`。
触发：向 `jar-mirror/trigger/job.json` 提交 `sources` / `limit`，或 Actions 手动 Run workflow，或每日定时（UTC 04:17）。

**镜像默认不改写订阅里的 jar 地址**：镜像和原地址同样在 `raw.githubusercontent.com`，换过去对国内盒子没有收益；
`cdn.jsdelivr.net` 对 `.jar` 返 403，不能当主通道。镜像只用于「原仓库删了 jar」时的定向兜底。
例外见下一节：成人单仓改成由本仓库同源托管 jar。

## 4. 成人单仓自托管 jar（`scripts/adult-jar-pages.mjs`）

`adult.json` 里 9 成以上站点依赖外部 jar，而这些仓库随时删库（`Yoursmile.jar`、jihulab 的 `XBPQ.jar` 都已 404）。
构建结束后跑一遍上面的脚本，把成人站引用的 jar 全部换成本仓库托管的副本：

1. 按 `;md5;` 或原地址在 `jar/index.json` 里找到镜像文件，改写为 `<发布前缀>/jar/<file>;md5;<md5>`
2. jar 从仓库根 `jar/` 复制到 `dist/jar/`，随产物一起发布，因此与订阅 JSON **同 host**——JSON 拉得到，jar 就拉得到
3. 发布前缀跟着构建走：Pages 开着就是 `https://<owner>.github.io/<repo>`，否则是 `gh-pages` 的 raw 地址
4. 索引里没有、或仓库里缺文件的，原样保留，不瞎改
5. 写盘前自检：站点数不变、每站有 key、JSON 可解析

`adult.json` 与 `adult-mirror.json` 内容完全一致（后者只为兼容早期测试地址）。当前覆盖 118/119 个带 jar 的成人站，
托管 10 个 jar 约 14.8MB。首次换源后建议清一次影视仓缓存，避免继续用旧的 jar。
