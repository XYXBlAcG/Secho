# 指南：在 Windows 上安装 ComfyUI，供 Mac 上的 Secho 调用

适用场景：Secho 运行在 Mac（本项目），ComfyUI 跑在同一局域网的 Windows 电脑（带 NVIDIA 显卡），通过 HTTP 连接生成角色图片。本指南只做**局域网/组网访问**，不要把 ComfyUI 直接暴露到公网。

## 1. 硬件与环境要求

| 项目 | 建议                                                                      |
| ---- | ------------------------------------------------------------------------- |
| 系统 | Windows 10/11 64 位                                                       |
| 显卡 | NVIDIA（RTX 20 系及以上）；SDXL 建议 8GB+ 显存，6GB 可跑但慢/需省显存参数 |
| 磁盘 | 预留 30–50GB（ComfyUI + 模型）                                            |
| 驱动 | 安装最新 NVIDIA Game Ready/Studio 驱动，`nvidia-smi` 能正常输出           |
| 网络 | Windows 与 Mac 在同一 Wi-Fi/网段；或都装 Tailscale（推荐跨网络时用）      |

> AMD/Intel 显卡也可运行 ComfyUI，但生态与速度不如 NVIDIA；本指南以 NVIDIA 为例。

## 2. 安装 ComfyUI（推荐 Portable 版）

1. 打开 <https://github.com/comfyanonymous/ComfyUI/releases>，下载最新的 **`ComfyUI_windows_portable_nvidia.7z`**（若页面提供 `cu12x` 等变体，选与驱动匹配的新 CUDA 版本）。
2. 用 7-Zip 解压到固定目录，例如 `D:\ComfyUI_windows_portable`（路径不要含中文/空格）。
3. 双击 `run_nvidia_gpu.bat` 启动。浏览器会自动打开 `http://127.0.0.1:8188`，能看到节点界面即安装成功。
4. 首次启动会下载少量依赖，保持网络畅通；控制台出现 `To see the GUI go to: http://127.0.0.1:8188` 即成功。

### 可选：手动安装（熟悉 Python 时）

```powershell
# 以 PowerShell 为例，需先安装 Git 与 Python 3.12（勾选 Add to PATH）
git clone https://github.com/comfyanonymous/ComfyUI.git D:\ComfyUI
cd D:\ComfyUI
python -m venv venv
.\venv\Scripts\activate
python -m pip install --upgrade pip
# 按 https://pytorch.org/get-started/locally/ 选择 CUDA 版本的 PyTorch 安装命令
pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu124
pip install -r requirements.txt
python main.py --listen 0.0.0.0 --port 8188
```

## 3. 安装模型

把模型放到对应目录（Portable 版在 `ComfyUI\models\` 下）：

| 类型                  | 目录                 | 推荐                                                                                       |
| --------------------- | -------------------- | ------------------------------------------------------------------------------------------ |
| 底模（checkpoint）    | `models\checkpoints` | 动漫 SDXL 底模：Animagine XL 3.1 / Illustrious XL / Pony Diffusion V6 XL（任一，约 6–7GB） |
| VAE（部分底模内置）   | `models\vae`         | 对应底模推荐 VAE（如 sdxl_vae.safetensors）                                                |
| 参考图一致性（P1 用） | 自定义节点安装       | IP-Adapter Plus + CLIP Vision（ComfyUI_IPAdapter_plus）                                    |
| 可选 ControlNet       | `models\controlnet`  | OpenPose / Depth（固定姿势用）                                                             |

下载渠道：Hugging Face、Civitai（需登录）、模型作者页。**只下载可信来源**；文件放好后在 ComfyUI 界面 `Load Checkpoint` 能看到即可。

### 安装 ComfyUI-Manager（强烈建议）

```powershell
cd D:\ComfyUI_windows_portable\ComfyUI\custom_nodes
git clone https://github.com/ltdrdata/ComfyUI-Manager.git
```

重启 ComfyUI 后菜单出现 Manager，可在界面里安装/更新自定义节点（IP-Adapter 等）。

## 4. 让 Mac 能访问（局域网）

### 4.1 启动时监听所有网卡

Portable 版默认只监听 `127.0.0.1`。在 ComfyUI 根目录新建 `run_lan.bat`（或修改原 bat 的启动参数），内容：

```bat
@echo off
.\python_embeded\python.exe -s ComfyUI\main.py --listen 0.0.0.0 --port 8188
pause
```

双击运行。控制台应出现 `Starting server ... 0.0.0.0:8188`。

手动安装版则在启动命令加 `--listen 0.0.0.0 --port 8188`。

### 4.2 放行 Windows 防火墙

以**管理员** PowerShell 执行（只对专用网络放行）：

```powershell
New-NetFirewallRule -DisplayName "ComfyUI 8188" -Direction Inbound -Protocol TCP -LocalPort 8188 -Action Allow -Profile Private
```

### 4.3 找到 Windows 的局域网 IP 并固定

```powershell
ipconfig
```

记下无线/以太网适配器的 IPv4，例如 `192.168.1.50`。建议在路由器里为该电脑设置 **DHCP 静态保留**，避免 IP 变化。

### 4.4 从 Mac 测试

在 Mac 终端执行：

```bash
curl http://192.168.1.50:8188/system_stats
```

返回包含 `system`/`devices` 的 JSON 即连通；打不开时依次检查：同一网段、`--listen 0.0.0.0`、防火墙规则、Windows 网络是否为「专用」。

### 4.5 跨网络/远程（可选）

两台机器都安装 [Tailscale](https://tailscale.com/)，登录同一账号；Windows 的 Tailscale IP（`100.x.x.x`）可直接访问 8188，无需公网端口映射。Secho 的 Provider 地址填 `http://100.x.x.x:8188`。

## 5. 为 Secho 准备 API 工作流

Secho 调用 ComfyUI 的 HTTP API（不是网页操作）：

1. 在 ComfyUI 网页界面搭好工作流：`Load Checkpoint → CLIP Text Encode(正向/负向) → Empty Latent Image → KSampler → VAE Decode → SaveImage`。
2. 打开设置（齿轮）→ 开启 **Dev Mode**（开发者模式）→ 菜单出现 **Save (API Format)**。
3. 点击 **Save (API Format)** 导出 `workflow_api.json`，这就是 Secho 需要的模板。
4. 在 Secho 的媒体 Provider 配置里会提供：工作流 JSON、提示词节点位置（正向/负向文本节点 id）、种子节点、尺寸节点、输出节点；P0 先支持标准模板，复杂工作流后续再扩展。
5. 参考图一致性（P1）：工作流中加入 `LoadImage` + IP-Adapter 节点，Secho 会先通过 `/upload/image` 上传参考图再提交工作流。

API 关键端点（供排查）：

- `POST /prompt`：提交工作流，返回 `prompt_id`
- `GET /history/{prompt_id}`：查询执行结果
- `GET /view?filename=...`：下载生成图片
- `GET /object_info`：查看节点定义
- `POST /upload/image`：上传参考图（P1）

## 6. 安全建议

- **只在局域网或 Tailscale 内使用**；ComfyUI 没有账号系统，不要把 8188 端口映射到公网。
- Windows 防火墙规则只对「专用网络」放行，关闭公用网络上的入站。
- 如果必须远程，使用 Tailscale/ZeroTier + 强密码的本地反向代理，并限制来源 IP。
- 定期清理 `ComfyUI\output` 与临时上传；Secho 侧会保存自己的生成结果。

## 7. 常见问题

| 现象                        | 处理                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| Mac 打不开 `http://IP:8188` | 确认 `--listen 0.0.0.0`、防火墙规则、同网段；Windows 上 `curl http://127.0.0.1:8188` 先自测 |
| 浏览器能开、API 报错        | 确认导出的是 **API Format** 工作流；节点 id 与模板匹配                                      |
| 显存不足/很慢               | 换更小分辨率（如 832×1216）、加 `--lowvram`、关闭其他占显存程序                             |
| 出图很慢                    | 首次加载模型慢属正常；减少 steps（20–28）、使用 SDXL Turbo/Lightning（若用）                |
| 模型不显示                  | 放错目录或格式不支持；重启 ComfyUI，`Load Checkpoint` 检查                                  |
| IP 变了连不上               | 路由器设置 DHCP 静态保留，或改用 Tailscale IP                                               |
| 安装自定义节点失败          | 用 ComfyUI-Manager 安装；注意节点与 ComfyUI 版本兼容                                        |

## 8. 完成后告诉我

1. Windows 上 ComfyUI 的访问地址（例如 `http://192.168.1.50:8188`，仅局域网/Tailscale）；
2. 使用中的底模名称；
3. 导出的 API 工作流 JSON（后续可在 Secho 媒体设置里粘贴/上传）。

拿到这三项后，我会在 Secho 里完成 P0（Provider 接入 + 测试连接）并开始 P1（聊天中让角色发一张外观一致的自拍）。
