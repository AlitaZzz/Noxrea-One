/**
 * 登录 / 注册弹窗（specs/web/public-home-login-modal.md 规则 3「登录弹窗」）。
 * 左侧为品牌展示区（应用内置视频轮播背景，叠加青柠极光带与逐字入场标题），
 * 右侧为登录/注册表单：自定义字段校验、密码可见切换、聚光卡片。
 * 提交后调用 entities/user 的登录/注册命令，成功后由 app 层宿主负责关闭弹窗与跳转 next。
 * 视觉统一到应用品牌色（石墨深色 + 青柠 #c7f43d），动效均为纯 CSS/轻量 JS 自实现。
 * 以居中大弹窗承载（桌面左右各半，lg 以下仅右栏表单），不再依赖视口单位。
 */

"use client";

import {
  AUTH_PASSWORD_MAX_BYTES,
  AUTH_PASSWORD_MIN_LENGTH,
  AUTH_USERNAME_MAX_LENGTH,
  AUTH_USERNAME_MIN_LENGTH,
  passwordByteLength,
} from "@leosa/shared/auth";
import { useCallback, useEffect, useState } from "react";

import { SpinnerIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { login, register } from "@/entities/user";
import { SESSION_EXPIRED_FLAG } from "@/lib/api/client";
import i18n from "@/lib/i18n/config";

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? "Leosa";
/** 品牌青柠：引用 globals.css 变量，避免双处漂移 */
const LIME = "var(--primary)";
/** 品牌青柠的透明度变体：由同一变量经 color-mix 派生 */
const limeAlpha = (alpha: number) =>
  `color-mix(in srgb, var(--primary) ${Math.round(alpha * 100)}%, transparent)`;

// ── Types ──

type AuthMode = "signin" | "signup";

interface LoginModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 登录 / 注册成功后的 app 层收尾（关闭弹窗、按 next 跳转） */
  onSuccess: () => void;
}

// ── 逐字入场标题 ──

function SplitText({ text, delay = 0, stagger = 55, className, style }: {
  text: string;
  delay?: number;
  stagger?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <span className={className} style={style} aria-label={text}>
      {text.split("").map((ch, i) => (
        <span
          key={i}
          aria-hidden
          className="inline-block opacity-0 login-anim"
          style={{ animation: `loginCharIn 0.65s cubic-bezier(0.22, 1, 0.36, 1) ${delay + i * stagger}ms forwards` }}
        >
          {ch === " " ? " " : ch}
        </span>
      ))}
    </span>
  );
}

// ── 视频轮播 ──

function VideoCarousel({ onReady }: { onReady: () => void }) {
  // Login backgrounds are application-owned static assets. Discovering them with
  // four HEAD requests delayed the first frame and made every visit pay the cost.
  const videos = ["login-bg/bg-v1", "login-bg/bg-v2", "login-bg/bg-v3", "login-bg/bg-v4"];
  const [current, setCurrent] = useState(0);
  const currVideo = videos[current];
  const nextVideo = videos[(current + 1) % videos.length];

  // 视频先出：遮罩、极光与文字由 LeftPanel 在视频可播放（onReady）后才渲染
  return (
    <>
      <video
        key={currVideo}
        className="login-anim absolute inset-0 h-full w-full object-cover opacity-0"
        style={{ animation: "loginFadeIn 0.6s ease-out 0.1s forwards" }}
        autoPlay
        muted
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        preload="auto"
        src={`/${currVideo}.mp4`}
        onCanPlay={onReady}
        onError={() => {
          onReady();
          setCurrent((c) => (c + 1) % videos.length);
        }}
        onEnded={() => setCurrent((c) => (c + 1) % videos.length)}
      />
      {/* The next clip is fetched only as metadata; the active clip remains the
          only decoder until the carousel is close to switching. */}
      <video
        key={`next-${nextVideo}`}
        className="pointer-events-none absolute h-px w-px opacity-0"
        muted
        playsInline
        preload="metadata"
        src={`/${nextVideo}.mp4`}
      />
    </>
  );
}

// ── 青柠极光带（相对左栏尺寸，不依赖视口单位） ──

function AuroraLayer() {
  return (
    <div
      className="login-anim pointer-events-none absolute inset-0 overflow-hidden opacity-0"
      style={{ animation: "loginFadeIn 0.6s ease-out 0.1s forwards" }}
    >
      <div
        className="login-anim absolute rounded-full"
        style={{
          width: "140%", height: "45%", top: "16%", left: "-18%",
          background: `radial-gradient(closest-side, ${limeAlpha(0.26)}, transparent 70%)`,
          filter: "blur(70px)", mixBlendMode: "screen",
          animation: "loginAuroraDrift1 16s ease-in-out infinite",
        }}
      />
      <div
        className="login-anim absolute rounded-full"
        style={{
          width: "110%", height: "35%", bottom: "6%", right: "-12%",
          background: `radial-gradient(closest-side, ${limeAlpha(0.14)}, transparent 70%)`,
          filter: "blur(90px)", mixBlendMode: "screen",
          animation: "loginAuroraDrift2 20s ease-in-out infinite",
        }}
      />
    </div>
  );
}

// ── 左面板 ──

function LeftPanel() {
  const [videoReady, setVideoReady] = useState(false);

  // 兜底：视频异常加载不出来时，3 秒后照常显示文字，避免左侧一直空白
  useEffect(() => {
    const t = setTimeout(() => setVideoReady(true), 3000);
    return () => clearTimeout(t);
  }, []);

  return (
    <div
      className="relative hidden w-1/2 flex-col items-center justify-center overflow-hidden bg-background lg:flex"
      style={{
        backgroundImage: "radial-gradient(color-mix(in srgb, var(--foreground) 5%, transparent) 1px, transparent 1px)",
        backgroundSize: "26px 26px",
      }}
    >
      {/* 先出视频，可播放后再依次出遮罩、极光与文字动画 */}
      <VideoCarousel onReady={() => setVideoReady(true)} />

      {videoReady && (
        <>
          {/* 压暗遮罩：让极光与文字更突出 */}
          <div className="login-anim absolute inset-0 bg-black/35 opacity-0" style={{ animation: "loginFadeIn 0.6s ease-out 0.1s forwards" }} />
          <AuroraLayer />

          <div className="relative z-20 px-12 text-center">
            <h1 className="mb-4 text-4xl font-bold tracking-tight text-white"
              style={{ textShadow: `0 0 24px ${limeAlpha(0.35)}`, perspective: 600 }}>
              <SplitText text={APP_NAME} />
            </h1>
            <p
              className="login-anim relative inline-block text-xl font-semibold leading-relaxed opacity-0"
              style={{
                background: `linear-gradient(90deg, color-mix(in srgb, var(--foreground) 90%, transparent), ${LIME}, var(--primary))`,
                backgroundClip: "text",
                WebkitBackgroundClip: "text",
                color: "transparent",
                filter: `drop-shadow(0 0 14px ${limeAlpha(0.25)})`,
                animation: "loginFadeUp 0.7s ease-out 0.75s forwards",
              }}
            >
              {i18n.t("auth.login.tagline")}
              <span
                className="login-anim absolute -bottom-2 left-1/2 h-px w-3/4 -translate-x-1/2"
                style={{
                  background: `linear-gradient(90deg, transparent, ${LIME}, transparent)`,
                  backgroundSize: "200% 100%",
                  animation: "loginUnderlineFlow 3.5s linear infinite",
                }}
              />
            </p>
          </div>
        </>
      )}
    </div>
  );
}

// ── 右面板 ──

function RightPanel({
  mode,
  onToggle,
  loading,
  onSubmit,
  username,
  setUsername,
  password,
  setPassword,
  errors,
}: {
  mode: AuthMode;
  onToggle: () => void;
  loading: boolean;
  onSubmit: (e: React.FormEvent) => void;
  username: string;
  setUsername: (v: string) => void;
  password: string;
  setPassword: (v: string) => void;
  errors: { username?: string; password?: string };
}) {
  const isSignin = mode === "signin";

  return (
    <div
      // 弹窗内垂直居中（m-auto 在内容超出时回退为可滚动顶部对齐）；弹窗高度不足时
      // 右栏自身滚动，不撑破弹窗，表单不再贴顶。
      className="relative flex min-h-0 w-full overflow-y-auto bg-background px-6 py-10 sm:px-8 lg:w-1/2 lg:flex-none"
      style={{
        backgroundImage: "radial-gradient(color-mix(in srgb, var(--foreground) 5%, transparent) 1px, transparent 1px)",
        backgroundSize: "26px 26px",
      }}
    >
      <div className="relative m-auto w-full max-w-[420px]">
        <div className="mb-8 text-center lg:hidden">
          <h1 className="text-2xl font-bold text-primary">{APP_NAME}</h1>
        </div>

        <Card
          className="login-anim w-full opacity-0"
          style={{ animation: "loginFadeUp 0.7s ease-out 0.3s forwards" }}
        >
          <CardHeader>
            <DialogTitle className="text-xl font-semibold">
              {isSignin ? i18n.t("auth.login.title") : i18n.t("auth.login.createAccount")}
            </DialogTitle>
            <DialogDescription>
              {isSignin ? i18n.t("auth.login.subtitle", { name: APP_NAME }) : i18n.t("auth.login.createSubtitle")}
            </DialogDescription>
            <CardAction>
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={onToggle}
                className="h-auto p-0 font-medium text-primary"
              >
                {isSignin ? i18n.t("auth.login.registerNow") : i18n.t("auth.login.loginNow")}
              </Button>
            </CardAction>
          </CardHeader>

          <form onSubmit={onSubmit} className="ui-select-none flex flex-col gap-6" noValidate>
            <CardContent className="space-y-5">
              <div>
                <Label htmlFor="login-username" className="mb-2 text-foreground">{i18n.t("auth.login.username")}</Label>
                <Input
                  id="login-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={i18n.t("auth.login.usernamePlaceholder")}
                  aria-invalid={errors.username ? true : undefined}
                  aria-describedby={errors.username ? "login-username-error" : undefined}
                />
                {errors.username && (
                  <p id="login-username-error" className="mt-1.5 text-sm text-destructive">{errors.username}</p>
                )}
              </div>

              <div>
                <Label htmlFor="login-password" className="mb-2 text-foreground">{i18n.t("auth.login.password")}</Label>
                <PasswordInput
                  id="login-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={i18n.t("auth.login.passwordPlaceholder")}
                  aria-invalid={errors.password ? true : undefined}
                  aria-describedby={errors.password ? "login-password-error" : undefined}
                  showLabel={i18n.t("auth.login.showPassword")}
                  hideLabel={i18n.t("auth.login.hidePassword")}
                />
                {errors.password && (
                  <p id="login-password-error" className="mt-1.5 text-sm text-destructive">{errors.password}</p>
                )}
              </div>
            </CardContent>

            <CardFooter className="flex-col gap-2">
              <Button
                type="submit"
                size="lg"
                disabled={loading}
                className="login-anim relative w-full overflow-hidden"
              >
                {/* 斜向光泽周期性扫过 */}
                <span
                  className="login-anim pointer-events-none absolute inset-0"
                  style={{
                    background: "linear-gradient(115deg, transparent 35%, rgba(255,255,255,0.35) 50%, transparent 65%)",
                    animation: "loginSheen 3.8s ease-in-out infinite",
                  }}
                />
                <span className="relative flex items-center justify-center gap-2">
                  {loading ? (
                    <>
                      <SpinnerIcon className="h-4 w-4 animate-spin" />
                      {i18n.t("common.processing")}
                    </>
                  ) : isSignin ? (
                    i18n.t("auth.login.signIn")
                  ) : (
                    i18n.t("auth.login.signUp")
                  )}
                </span>
              </Button>
            </CardFooter>
          </form>
        </Card>
      </div>
    </div>
  );
}

// ── Main ──

export default function LoginModal({ open, onOpenChange, onSuccess }: LoginModalProps) {
  const { message } = useAppFeedback();

  // 会话过期跳转而来：读取 client.ts 留下的一次性标记，展示「会话过期」提示
  useEffect(() => {
    try {
      if (sessionStorage.getItem(SESSION_EXPIRED_FLAG) !== "1") return;
      sessionStorage.removeItem(SESSION_EXPIRED_FLAG);
      message.error(i18n.t("error.session_expired"));
    } catch { /* sessionStorage 不可用时跳过 */ }
  }, [message]);

  const [mode, setMode] = useState<AuthMode>("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ username?: string; password?: string }>({});

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();

      // 自定义校验，替代浏览器原生「请填写此字段」气泡
      const nextErrors: { username?: string; password?: string } = {};
      if (!username.trim()) {
        nextErrors.username = i18n.t("error.auth.username_required");
      } else if (
        mode === "signup" &&
        (username.trim().length < AUTH_USERNAME_MIN_LENGTH || username.trim().length > AUTH_USERNAME_MAX_LENGTH)
      ) {
        nextErrors.username = i18n.t("error.auth.username_length");
      }
      if (!password) {
        nextErrors.password = i18n.t("error.auth.password_required");
      } else if (mode === "signup" && password.length < AUTH_PASSWORD_MIN_LENGTH) {
        nextErrors.password = i18n.t("error.auth.password_length");
      } else if (mode === "signup" && passwordByteLength(password) > AUTH_PASSWORD_MAX_BYTES) {
        nextErrors.password = i18n.t("error.auth.password_too_long");
      }
      if (Object.keys(nextErrors).length > 0) {
        setErrors(nextErrors);
        return;
      }
      setErrors({});

      setLoading(true);

      try {
        if (mode === "signin") {
          await login(username, password);
          message.success(i18n.t("auth.login.welcomeBack"));
        } else {
          await register(username, password);
          message.success(i18n.t("auth.login.accountCreated"));
        }
        onSuccess();
      } catch (err: unknown) {
        message.error((err as Error).message || i18n.t("error.unknown"));
      } finally {
        setLoading(false);
      }
    },
    [mode, username, password, onSuccess, message]
  );

  const toggleMode = useCallback(() => {
    setMode((prev) => (prev === "signin" ? "signup" : "signin"));
    setUsername("");
    setPassword("");
    setErrors({});
  }, []);

  // 输入时实时清除对应字段的错误
  const handleUsernameChange = useCallback((v: string) => {
    setUsername(v);
    setErrors((prev) => (prev.username ? { ...prev, username: undefined } : prev));
  }, []);

  const handlePasswordChange = useCallback((v: string) => {
    setPassword(v);
    setErrors((prev) => (prev.password ? { ...prev, password: undefined } : prev));
  }, []);

  // 提交中忽略关闭请求，防止迟到结果造成跳转或状态错乱
  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen && loading) return;
      onOpenChange(nextOpen);
    },
    [loading, onOpenChange]
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[min(1120px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-none lg:h-[min(720px,calc(100dvh-2rem))] lg:flex-row">
        <LeftPanel />
        <RightPanel
          mode={mode}
          onToggle={toggleMode}
          loading={loading}
          onSubmit={handleSubmit}
          username={username}
          setUsername={handleUsernameChange}
          password={password}
          setPassword={handlePasswordChange}
          errors={errors}
        />
      </DialogContent>
    </Dialog>
  );
}
