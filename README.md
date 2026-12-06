# 知乎清醒搭子 · FactBuddy

知乎黑客松 S3「社区 × 数字伙伴」赛道项目。

招聘 JD、租房文案和商品宣传常把关键条件藏在一句承诺里。FactBuddy 用红笔标出值得核验的原话，解释条件哪里含糊，并给出可以直接发给对方的追问。

- 首页可以切换案例、拖动红笔透镜，也可以直接粘贴文字试扫。访客点开 `/app` 就能使用审阅台。
- 审阅台采用黄金三角布局。左侧裁决和中间原文按 38/62 排布，展开「问搭子」后切为 30/41/29。点击原文标注可定位左侧裁决。
- 「或试试示例截图」直接发送内置虚构招聘文案。识图时保留预览，超过 5 秒可切换为粘贴文字并保留草稿。
- 右侧追问可一键归档为左侧「追问补充」，并纳入「复制全部 N 句追问」。稿件、会话和归档保存在当前浏览器的 `localStorage`。

## 本地启动与验证

需要 Node.js 20.19 或更高版本。在仓库根目录执行：

```sh
npm install
npm run dev
```

打开 [http://localhost:5173](http://localhost:5173)。Vite 将 `/api` 代理至 Express 的 3000 端口。`/app?preset=jd`、`/app?preset=rent`、`/app?preset=tech` 可直达三套演示稿。

## 接入真实模型

将根目录的 `.env.example` 复制为 `.env`。部署平台可直接设置同名服务端变量。

| 变量 | 用途 |
| --- | --- |
| `LLM_API_BASE_URL` | OpenAI 兼容 API 的基地址，比如供应商提供的 `https://…/v1` |
| `LLM_API_KEY` | 同一供应商的 API Key |
| `LLM_MODEL` | 文本分析和追问的模型 ID |
| `LLM_VISION_MODEL` | 截图分析使用的视觉模型 ID，需支持 `image_url` 图片输入 |
| `LLM_DISABLE_THINKING` | 默认 `false`。设为 `true` 时，DeepSeek 使用 `thinking: { type: 'disabled' }`，其他模型沿用 `enable_thinking: false` |
| `LLM_MAX_INPUT_CHARS` | 默认 5000，最多 24000。在线模型只审阅截取范围，纸面保留完整原文 |
| `LLM_VISION_TIMEOUT_MS` | 截图模型超时，默认 20000，最大 120000 毫秒 |
| `ZHIHU_ACCESS_SECRET` | 可选。展开「知乎一线经验」才按白名单话题检索，首屏无需等待 |

接入 DeepSeek 官方 API 时，设置 `LLM_API_BASE_URL=https://api.deepseek.com`，将 `LLM_MODEL` 和 `LLM_VISION_MODEL` 都设为 `deepseek-flash`，并在托管平台填写对应的 `LLM_API_KEY`。官方基地址带 `/v1` 时也会归一到 `/chat/completions`。如需关闭思考，设 `LLM_DISABLE_THINKING=true`。

接入百炼时，可先在控制台确认同一地域和业务空间可用的模型，再设置 `LLM_API_BASE_URL=https://<WorkspaceId>.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`，`LLM_MODEL=qwen-flash`（或 `qwen-plus`），`LLM_VISION_MODEL=qwen3-vl-plus`。在确认两个模型都兼容参数后设 `LLM_DISABLE_THINKING=true`，再用实际图片做一次联调。

更新配置后重启服务。文本与追问的模型请求超时为 30 秒。文本分析和截图最多生成 1600 token，追问最多 800 token，只向模型带入稿件摘要、当前条目和最近四轮对话。上传、拖入或粘贴过大的 PNG/JPG 时，浏览器将其缩到长边 1600 像素以内并以 JPEG 质量 0.85 编码。接口接受 5 MB 以内的图片，`/api/analyze` 的 JSON 请求体上限为 15 MB。

无 Key、上游故障或模型输出无效时，文本分析和追问自动使用规则，并注明降级原因。截图无法识别时，纸面保留草稿和截图，可粘贴截图文字后选择「仅文字排雷」。用于评审的三套演示稿无须联网。

可选知乎 OAuth 使用 `ZHIHU_OAUTH_APP_ID`、`ZHIHU_OAUTH_APP_KEY`、`ZHIHU_OAUTH_REDIRECT_URI` 和至少 32 字节的随机 `SESSION_JWT_SECRET`。线上回调采用注册的 HTTPS `/api/auth/callback` 地址，浏览器会话使用 HttpOnly Cookie。评审路径无需授权。

## 公网额度与评委链接

`TRUST_PROXY` 默认 `false`，直连时使用连接地址。若部署链路确定只有一跳并会重写转发头，可配置 `1`。复杂代理拓扑填写可信代理的普通 IP/CIDR 列表，IPv4 地址使用普通 IPv4 写法。代理入口避免直接暴露源站。在 HTTPS 反代后核实 Express 正确识别 HTTPS，确保签发的 Cookie 带 `Secure`。

| 额度 | 默认值与配置 |
| --- | --- |
| 出口 IP | 每分钟 120 次，`RATE_LIMIT_IP_PER_MIN`。仅收费接口及会话签发，先于 JSON 读取 |
| 匿名会话 | 并发 1、每分钟 5 次、每天 12 点，由 `RATE_LIMIT_SESSION_CONCURRENT`、`RATE_LIMIT_SESSION_PER_MIN`、`RATE_LIMIT_SESSION_DAILY_POINTS` 控制 |
| 公开池 | 并发 6、每天 300 点，由 `RATE_LIMIT_PUBLIC_CONCURRENT`、`RATE_LIMIT_PUBLIC_DAILY_POINTS` 控制 |
| 评委池 | 并发 2、每天 150 点、单会话每天 40 点，由 `RATE_LIMIT_JUDGE_CONCURRENT`、`RATE_LIMIT_JUDGE_DAILY_POINTS`、`RATE_LIMIT_JUDGE_SESSION_DAILY_POINTS` 控制 |

文字与追问 1 点，截图 3 点。上游发出前预扣点数和并发，超时保留扣点，并发结束即释放。每日额度于北京时间零点更新。计数在进程内，重启或横向扩容会重新计数，部署时使用一个常驻实例并给上游账户配置消费保护。可配置稳定的随机 `SESSION_SECRET` 保持签名 Cookie 跨重启有效。

生成口令可运行 `node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))"`。在服务端设置 `JUDGE_TOKEN`，私下发送 `https://your-domain.com/?judge=<口令>` 或 `https://your-domain.com/app?judge=<口令>`。浏览器会收到评委 Cookie 并被 302 到干净地址。默认有效期 4 小时，由 `JUDGE_SESSION_TTL_SECONDS` 控制。变更口令会作废旧评委 Cookie。代理和分析工具应避免记录 `judge` 查询参数。

`POST /api/session` 返回当前浏览器的池类型及剩余会话额度。分析和追问响应通过 `X-FactBuddy-Mode: model | fallback` 与可选的 `X-FactBuddy-Fallback-Reason` 区分模式。对于截图，限流、超时和不可用会保留草稿及预览，允许切换为文字排雷。

## 单端口零数据库部署

1. 在平台设置 `NODE_ENV=production`、`PORT` 和所需模型配置。服务默认绑定 `0.0.0.0`。
2. 构建命令使用 `npm install --include=dev && npm run build`，启动命令使用 `npm start`。
3. 将 `/`、`/app`、静态资源和 `/api/*` 指向同一个 Express 服务。Express 使用前端入口文件响应 `/app` 的直接访问和刷新。`GET /api/health` 可用于健康检查。
4. 如有反向代理，图片分析路径允许至少 15 MB 的请求体，并确保代理超时覆盖配置的模型超时与上传时间。

本地生产构建默认提供 [http://localhost:3000](http://localhost:3000)。

### 腾讯云 CloudBase 云托管

1. 在云托管选择「容器型托管」并创建 `factbuddy` 服务。部署方式选「本地代码 / 上传代码包」，上传根目录直接含 `Dockerfile` 的 ZIP。
2. 监听端口填 `3000`，Dockerfile 名称填 `Dockerfile`，目标目录选 ZIP 根目录。开启公网访问并让新版本承接 100% 流量。比赛期间把最小和最大实例数都设为 `1`，因为当前配额计数在进程内。
3. 在版本的环境变量中填写 `NODE_ENV=production`、`TRUST_PROXY=1`、`LLM_DISABLE_THINKING=true`、`LLM_API_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`、`LLM_VISION_MODEL`、`SESSION_SECRET` 和 `JUDGE_TOKEN`。端口如需手动传入环境变量，也填 `PORT=3000`。实际 Key 和口令通过控制台填写。
4. 版本就绪后取服务的 HTTPS 域名，验证 `/api/health` 显示 `model: true`，再运行下方冒烟测试。控制台默认域名可用于测试。长期发布可绑定自定义 HTTPS 域名，并把根路径 `/` 的请求透传到该服务。

## 冒烟测试

```sh
npm run test:smoke
npm run test:live
npm run test:live -- --url https://your-domain.com --image ./client/public/factbuddy-sample-jd.png
npm run test:live -- --url https://your-domain.com --image ./client/public/factbuddy-sample-jd.png --judge-token '<评委口令>'
```

`test:live` 默认请求 `http://localhost:3000`，可通过 `--url` 或 `FACTBUDDY_BASE_URL` 改为公网地址。Key 由目标服务配置。脚本检查文字、追问、可选截图均使用真实模型，同时核对两个独立浏览器会话各自扣点。传评委口令时再校验 302、Cookie 安全属性和保留池的真实模型调用。也可用本地环境变量 `FACTBUDDY_SMOKE_JUDGE_TOKEN` 提供口令，避免命令历史保存口令。截图的命中率按模型转录文本核对；模型降级或校验失败会返回非零退出码。

两页视觉与交互原型位于 `prototypes/`。
