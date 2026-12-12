# 订阅源合并报告

> 生成时间：2026-12-12T09:25:35.328Z · 源 10/12 可用 · 站点 8368 → 3849（合并掉 4392）

## 一、填给影视仓的地址

| 用途 | 地址 |
| --- | --- |
| **多仓订阅（推荐）** | `https://pettryi.github.io/yingshicang/multi.json` |
| 全部合集（单仓） | `https://pettryi.github.io/yingshicang/all.json` |
| 直播 | `https://pettryi.github.io/yingshicang/live.json` |

各源独立单仓（多仓里的每一项，也可以单独填）：

| 名称 | 站点 | 状态 | 地址 |
| --- | --- | --- | --- |
| 肥猫 | 40 | 🟢 自洽 | `https://pettryi.github.io/yingshicang/site/src1-43f9.json` |
| 王二小 | 96 | 🟢 自洽 | `https://pettryi.github.io/yingshicang/site/src2-3c06.json` |
| 老刘备 | 220 | 🔴 偏弱 | `https://pettryi.github.io/yingshicang/site/src3-fe52.json` |
| 小马 | 55 | 🟢 自洽 | `https://pettryi.github.io/yingshicang/site/src4-9ba1.json` |
| 4K小盒子 | 38 | 🔴 偏弱 | `https://pettryi.github.io/yingshicang/site/4k-f529.json` |
| 小盒子单仓 | 23 | 🟢 自洽 | `https://pettryi.github.io/yingshicang/site/src8-5f61.json` |
| 拾光多仓 | 669 | 🟢 自洽 | `https://pettryi.github.io/yingshicang/site/src9-4135.json` |
| 挺好分享多仓 | 291 | 🟢 自洽 | `https://pettryi.github.io/yingshicang/site/src10-79ff.json` |
| tvbox-hub 精选 | 2361 | 🟡 可用 | `https://pettryi.github.io/yingshicang/site/tvbox-hub-7223.json` |
| ysc-config 多仓 | 51 | 🟡 可用 | `https://pettryi.github.io/yingshicang/site/ysc-config-9512.json` |

## 二、源抓取状态

| 配置源 | 状态 | 仓数 | 站点 | 耗时 | 实际地址 |
| --- | --- | --- | --- | --- | --- |
| 肥猫 | ✅ 成功 | 1 | 40 | 0.7s | `https://6296.kstore.vip/facat.json` |
| 王二小 | ✅ 成功 | 1 | 97 | 1.1s | `https://d.kstore.dev/download/9280/wex.json` |
| 老刘备 | ✅ 成功 | 1 | 234 | 0.6s | `https://raw.liucn.cc/box/m.json` |
| 小马 | ✅ 成功 | 1 | 62 | 1.4s | `https://szyyds.cn/tv/x.json` |
| 饭太硬 | ❌ 失败 | 0 | 0 | 7.0s | fetch failed |
| 讴歌 | ❌ 失败 | 0 | 0 | 6.4s | fetch failed |
| 4K小盒子 | ✅ 成功 | 1 | 53 | 0.5s | `http://xhztv.top/4k.json` |
| 小盒子单仓 | ✅ 成功 | 1 | 54 | 0.6s | `http://xhztv.top/xhz` |
| 拾光多仓 | ✅ 成功 | 9 | 981 | 120.8s | `http://xmbjm.fh4u.org/dc.txt` |
| 挺好分享多仓 | ✅ 成功 | 5 | 444 | 101.5s | `http://ztha.top/TVBox/GYCK.json` |
| tvbox-hub 精选 | ✅ 成功 | 43 | 4870 | 48.6s | `https://guxia66898.github.io/tvbox-hub/dist/curated.json` |
| ysc-config 多仓 | ✅ 成功 | 16 | 1533 | 120.3s | `https://raw.githubusercontent.com/Lightconer/tvbox-ysc-config/main/output/%E5%A4%9A%E4%BB%93%E8%AE%A2%E9%98%85.json` |

## 三、自洽性评估

> type:3 站点依赖 spider jar 才能工作。一个配置里 site 不带自己的 jar、全部靠全局 spider，才算「自洽」，这也是社区里好用配置的共同形态。

| 仓 | 站点 | type0 | type1 | type3 | 依赖全局spider | 评分 | 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 肥猫 | 40 | 0 | 0 | 40 | 100% | 80 | 🟢 自洽 |
| 王二小 | 96 | 0 | 0 | 96 | 100% | 94 | 🟢 自洽 |
| 老刘备 | 228 | 0 | 14 | 214 | 50% | 95 | 🔴 偏弱 |
| 小马 | 61 | 1 | 15 | 45 | 91% | 84 | 🟢 自洽 |
| 4K小盒子 | 53 | 0 | 9 | 44 | 57% | 79 | 🔴 偏弱 |
| 小盒子单仓 | 54 | 0 | 0 | 54 | 100% | 84 | 🟢 自洽 |
| 拾光多仓 | 764 | 3 | 78 | 677 | 97% | 100 | 🟢 自洽 |
| 挺好分享多仓 | 409 | 1 | 15 | 393 | 98% | 100 | 🟢 自洽 |
| tvbox-hub 精选 | 3178 | 71 | 282 | 2789 | 83% | 98 | 🟡 可用 |
| ysc-config 多仓 | 1147 | 3 | 91 | 1047 | 86% | 99 | 🟡 可用 |
| 全部合集 | 3976 | 73 | 299 | 3566 | 86% | 60 | 🟡 可用 |

需要留意的：

- **老刘备**：只有 50% 的 type:3 站点依赖全局 spider，其余各自带 jar，客户端可能忽略
- **4K小盒子**：只有 57% 的 type:3 站点依赖全局 spider，其余各自带 jar，客户端可能忽略
- **tvbox-hub 精选**：只有 83% 的 type:3 站点依赖全局 spider，其余各自带 jar，客户端可能忽略
- **ysc-config 多仓**：只有 86% 的 type:3 站点依赖全局 spider，其余各自带 jar，客户端可能忽略
- **全部合集**：只有 86% 的 type:3 站点依赖全局 spider，其余各自带 jar，客户端可能忽略；13 个 jar 实测不可达；38 个站点依赖的 jar 打不开

## 四、去重结果

站点 8368 个，合并后 3849 个，消除重复 4392 个；直播 166 条，解析 238 条，jar 146 个（不可达 17 个）。

重复最多的几组：

| 站点 | 来自 | 被合并掉的来源 |
| --- | --- | --- |
| 🐼┃QQ频道：肥猫宝贝┃ | 肥猫 | 拾光多仓 / SVIP📚在线、拾光多仓 / VIP📚在线、挺好分享多仓 / 🚀高天流云、tvbox-hub 精选 / niubihu1-1号单仓 |
| 🐼┃豆瓣┃预告 | 肥猫 | ysc-config 多仓 / 肥猫、老刘备、tvbox-hub 精选 / jihulab-tvbox4431737、tvbox-hub 精选 / liu673cn-BOX单仓 |
| 🐼┃配置┃中心 | 肥猫 | 挺好分享多仓 / 🚀讴歌线路、tvbox-hub 精选 / 叙白讴歌支持弹幕、tvbox-hub 精选 / 叙白茶杯狐支持弹幕、ysc-config 多仓 / 肥猫 |
| 🐼┃网盘┃应用 | 肥猫 | ysc-config 多仓 / 肥猫 |
| 🎮┃游戏┃直播 | 肥猫 | 老刘备、tvbox-hub 精选 / dxawi、tvbox-hub 精选 / liu673cn-BOX单仓、tvbox-hub 精选 / liucn-m |
| ⚡┃闪电┃优汐 | 肥猫 | ysc-config 多仓 / 肥猫 |
| 🖍︎┃蜡笔┃影视 | 肥猫 | 老刘备、tvbox-hub 精选 / liu673cn-BOX单仓、tvbox-hub 精选 / liucn-m、ysc-config 多仓 / 肥猫 |
| 🏜┃潮流┃APP | 肥猫 | tvbox-hub 精选 / 菜妮💜线路、ysc-config 多仓 / 肥猫、tvbox-hub 精选 / 宝盒接口 |
| 🐼┃肥猫┃APP | 肥猫 | ysc-config 多仓 / 肥猫 |
| 🍚┃干饭┃APP | 肥猫 | ysc-config 多仓 / 肥猫 |
| 📀┃光盘┃APP | 肥猫 | ysc-config 多仓 / 肥猫 |
| 😌┃行动┃APP | 肥猫 | ysc-config 多仓 / 肥猫 |

字段冲突（保留了高优先级源的值）：

| 站点 | 字段 | 保留值 | 丢弃值 |
| --- | --- | --- | --- |
| 🐼┃QQ频道：肥猫宝贝┃ | name | 🐼┃QQ频道：肥猫宝贝┃ | 豆瓣｜公众号：拾光趣乐屋 |
| 🐼┃QQ频道：肥猫宝贝┃ | name | 🐼┃QQ频道：肥猫宝贝┃ | 豆瓣｜公众号：拾光趣乐屋 |
| 🐼┃QQ频道：肥猫宝贝┃ | name | 🐼┃QQ频道：肥猫宝贝┃ | 搜索 / 豆瓣[jar] |
| 🐼┃QQ频道：肥猫宝贝┃ | name | 🐼┃QQ频道：肥猫宝贝┃ | 🐯牛虎 ┃ 豆瓣热播 |
| 🐼┃豆瓣┃预告 | name | 🐼┃豆瓣┃预告 | 🚀┃叨观┃新片 |
| 🐼┃豆瓣┃预告 | name | 🐼┃豆瓣┃预告 | 🚀叨观荐影┃速递 |
| 🐼┃豆瓣┃预告 | name | 🐼┃豆瓣┃预告 | 🚀┃叨观┃新片 |
| 🐼┃豆瓣┃预告 | name | 🐼┃豆瓣┃预告 | 🚀┃叨观┃新片 |
| 🐼┃配置┃中心 | name | 🐼┃配置┃中心 | 接口失效 |
| 🐼┃配置┃中心 | name | 🐼┃配置┃中心 | 叙白配置｜中心 |
| 🐼┃配置┃中心 | jar | https://ncstatic-file.clewm.net/rsrc/202 | https://ncstatic-file.clewm.net/rsrc/202 |
| 🐼┃配置┃中心 | name | 🐼┃配置┃中心 | 配置｜中心 |
| 🎮┃游戏┃直播 | name | 🎮┃游戏┃直播 | 📽️┃一直播┃LIVE |
| 🎮┃游戏┃直播 | name | 🎮┃游戏┃直播 | 一直播LIVE |
| 🎮┃游戏┃直播 | name | 🎮┃游戏┃直播 | 📽️┃一直播┃LIVE |

key 冲突改名 999 处，例如：

- `push_agent` → `push_agent_2`（推送）
- `玩偶` → `玩偶_2`（👽玩偶哥哥┃4K弹幕）
- `米搜` → `米搜_2`（🦋┃米盘┃搜搜）
- `有声小说js` → `有声小说js_2`（🎧有声┃小说）
- `少儿教育` → `少儿教育_2`（📚少儿┃教育）
- `小学课堂` → `小学课堂_2`（📚小学┃课堂）
- `初中课堂` → `初中课堂_2`（📚初中┃课堂）
- `高中教育` → `高中教育_2`（📚高中┃课堂）

## 五、告警与建议

- 「老刘备」的直播源被丢弃：直播源地址不是 http(s)：./libs/tv/tvlive.txt
- 「老刘备」的直播源被丢弃：直播源地址不是 http(s)：./lib/tv/ipv6.m3u
- 「小马」的直播源被丢弃：直播源地址不是 http(s)：yqk
- 「小马」的ijk配置被丢弃：缺少 url
- 「小马」的ijk配置被丢弃：缺少 url
- 「饭太硬」子仓解析失败 http://www.饭太硬.net/tv：返回的是 HTML 页面而不是 JSON（源码可能被反爬拦截或需要验证）
- 「饭太硬」子仓解析失败 http://www.饭太硬.cc/tv：返回的是 HTML 页面而不是 JSON（源码可能被反爬拦截或需要验证）
- 「饭太硬」子仓解析失败 http://www.饭太硬.xyz/tv：fetch failed
- 「讴歌」子仓解析失败 http://tv.nxog.top/m/：HTTP 403 <html> <head><title>403 Forbidden</title></head> <body> <center><h1>403 Forbi...
- 「讴歌」子仓解析失败 https://欧歌.v.nxog.top/m/：fetch failed
- 「4K小盒子」的直播源被丢弃：缺少 url
- 「4K小盒子」的ijk配置被丢弃：缺少 url
- 「4K小盒子」的ijk配置被丢弃：缺少 url
- 「小盒子单仓」的ijk配置被丢弃：缺少 url
- 「小盒子单仓」的ijk配置被丢弃：缺少 url
- 「拾光多仓」展开耗时超过 120s，剩余 26 个子仓已跳过（可用 sourceBudgetMs 调大）
- 「拾光多仓」子仓解析失败 https://gh.jasonzeng.dev/https://raw.githubusercontent.com/xmbjm/svip/refs/heads/main/svip.json：fetch failed
- 「拾光多仓」子仓解析失败 http://miqk.cc/小米/DEMO.json：fetch failed
- 「拾光多仓」子仓解析失败 https://bitbucket.org/xduo/duoapi/raw/master/xpg.json：HTTP 404 <!DOCTYPE html> <html lang="en"> <head> <meta id="bb-bootstrap" data-current-...
- 「拾光多仓」子仓解析失败 https://6492.kstore.space/xnf/xnf.json：HTTP 401 domain name is invalid
- 源 `src5-4857` 已连续失败 18 次且从未成功（fetch failed），建议从 sources.yaml 移除
- 源 `src6-a934` 已连续失败 18 次且从未成功（fetch failed），建议从 sources.yaml 移除

---

本仓库只做「配置的结构合并与可用性检查」，不存储、不分发任何影视内容；所有源来自互联网公开分享，版权归原作者所有。
## 站点测活

- 探测 3976 个：alive 215 / dead 334 / uncertain 3427
- 其中无法探测 559 个（spider 站 ext 里没有地址，按 uncertain 保留，不误杀）
- 可探测站点 3417 个，alive 率 6%
- 空结果 13 个（活着但没数据，未剔除）
- spider 站还原真实 API 探测 24 个
- 媒体探测：本次未开启（probeDepth=basic）

## 衰减与熔断

- 账本跟踪 3952 个站点：watch 0 / out 0 / 回捞 0
- 熔断：未触发（上次 3849 → 本次 3849，阈值 20%）

## TLS 审计

- v.rbotv.cn：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: v.rbotv.cn. is not in the cert'...
- myd666.tv：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- www.feisuzyapi.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- www.putaojuchang.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- mk1080.top：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: mk1080.top. is not in the cert'...
- www.freeok.vip：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: www.freeok.vip. is not in the c...
- 5744422763.channelpl.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- xhztv.top：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: xhztv.top. is not in the cert's...
- xhztv.top：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: xhztv.top. is not in the cert's...
- api2.rinhome.com：CERT_HAS_EXPIRED certificate has expired
- www.hktvyun.com：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: www.hktvyun.com. is not in the ...
- 154.37.220.65：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: IP: 154.37.220.65 is not in the cert'...
- v.cute6.cn：DEPTH_ZERO_SELF_SIGNED_CERT self-signed certificate
- 107.173.211.148：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: IP: 107.173.211.148 is not in the cer...
- www.80yy3.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- huohu.yihn.cc：DEPTH_ZERO_SELF_SIGNED_CERT self-signed certificate
- www.mochadj.com：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: www.mochadj.com. is not in the ...
- www.3ayy.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- www.huajie2.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- yoyys.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- ys.sxtv.top：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: ys.sxtv.top. is not in the cert...
- www.857yhdm.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- www.bttt11.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- ds3xy2yunsa.xyz：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: ds3xy2yunsa.xyz. is not in the ...
- xn--b99b-wn6lw489o.v.nxog.top：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: xn--b99b-wn6lw489o.v.nxog.top. ...
- www.qupanshe.com：CERT_HAS_EXPIRED certificate has expired
- lbapiby.com：CERT_HAS_EXPIRED certificate has expired
- txcy-7oo1.txcy-pu.buzz：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- t4vebhhjvwbig4vgkgghh3rv85.lingtouyang1.top：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- xn--ieu270c.mnrj0z53.xyz：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- u1v2w3x4.zhazhijie66.buzz：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- 120.53.102.254：CERT_HAS_EXPIRED certificate has expired
- bt.muxia.fun：DEPTH_ZERO_SELF_SIGNED_CERT self-signed certificate
- caiji.kczyapi.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- haiwaikan.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- nhsyy.com：CERT_HAS_EXPIRED certificate has expired
- yydf.kele.plus：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Cert does not contain a DNS name
- www.guangbomi.com：CERT_HAS_EXPIRED certificate has expired
- xydm.baicai.buzz：DEPTH_ZERO_SELF_SIGNED_CERT self-signed certificate
- www.javsee.men：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- bttcj.com：CERT_HAS_EXPIRED certificate has expired
- api.kdapi.info：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: api.kdapi.info. is not in the c...
- tomziyuan.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- zy.ataoju.com：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: zy.ataoju.com. is not in the ce...
- lehootv.com：ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: Host: lehootv.com. is not in the cert...
- www.inmi.app：CERT_HAS_EXPIRED certificate has expired
- sc1080.top：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- www.caoliuzy.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- api.haiwaikan.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- www.siwazyw.cc：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- pornpinoy.com：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- you.lugiao12.top：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
- yiren96.cc：UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
