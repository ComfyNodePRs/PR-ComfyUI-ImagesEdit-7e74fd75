import { api } from "../../scripts/api.js";
import { accountMarkup, mountMemberAccount } from "./member-account.js";

export const memberMarkup = `
<dialog id="member-center" class="member-center" aria-labelledby="member-title">
    <header><h2 id="member-title">会员中心</h2><button id="member-close" type="button" class="icon" aria-label="关闭会员中心">×</button></header>
    <div class="member-content">
        <div id="member-tabs" class="member-tabs" role="group" aria-label="账号操作" hidden>
            <button id="member-login" type="button" aria-pressed="true">登录</button>
            <button id="member-register" type="button" aria-pressed="false">注册</button>
        </div>
        <form id="member-form" hidden>
            <label id="member-email-row">邮箱<input name="email" type="email" autocomplete="username" maxlength="320" required></label>
            <label id="member-password-row">密码<input name="password" type="password" autocomplete="current-password" maxlength="1024" required></label>
            <div id="member-code-row" class="member-code" hidden>
                <label>邮箱验证码<input name="verify_code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="16"></label>
                <button id="member-send" type="button">发送验证码</button>
            </div>
            <label id="member-invite-row" hidden>邀请码<input name="invitation_code" type="text" maxlength="128"></label>
            <label id="member-promo-row" hidden>优惠码（选填）<input name="promo_code" type="text" maxlength="128"></label>
            <label id="member-totp-row" hidden>动态验证码<input name="totp_code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></label>
            <section id="member-agreement" hidden>
                <details><summary>阅读会员协议</summary><div id="member-documents"></div></details>
                <label class="member-consent"><input name="agreement" type="checkbox">我已阅读并同意会员协议</label>
            </section>
            <button id="member-submit" type="submit" class="primary">登录</button>
            <button id="member-back" type="button" hidden>返回登录</button>
        </form>
        <p id="member-status" role="status"></p>
        <div id="member-captcha" hidden><a href="https://api.lumuyi.online/login" target="_blank" rel="noopener noreferrer">前往官网完成验证</a><p>完成后返回这里继续登录，会员 API Key 会自动同步。</p></div>
        <button id="member-retry" type="button" hidden>重试</button>
        ${accountMarkup}
    </div>
</dialog>`;

async function request(action, fields) {
    const response = await api.fetchApi(`/images-edit/member/${action}`, {
        method: "POST", cache: "no-store", timeoutMs: 75_000, skipStatusRetry: true,
        headers: { "X-ImagesEdit-Member": "1", "Content-Type": "application/json" },
        body: JSON.stringify(fields ?? {}),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
        const error = new Error(data?.error || `会员服务请求失败（HTTP ${response.status}）`);
        error.status = response.status;
        error.sessionExpired = data?.session_expired === true;
        throw error;
    }
    return data;
}

const keyStatus = {
    bound: "会员 API Key 已同步，可直接使用 AI 生图和修图。",
    no_plus: "当前账号没有 Plus 分组图像权限。",
    images_disabled: "当前 Plus 分组暂未开通图像功能。",
    unavailable: "暂时无法同步会员 API Key，请稍后重试。",
};

export function mountMemberCenter($, setKey, setAuthenticated) {
    const dialog = $("member-center"), entry = $("member-entry"), form = $("member-form");
    const fields = form.elements, send = $("member-send"), submit = $("member-submit");
    const channel = new BroadcastChannel("ComfyUI-ImagesEdit.member");
    const accountPanel = mountMemberAccount($, request, run, () => sync(false));
    let view = "login", settings, user, busy = false, disposed = false, refreshPending = false;
    let retry = false, countdownUntil = 0, countdownTimer;

    function status(message = "", error = false) {
        $("member-status").textContent = message;
        $("member-status").classList.toggle("error", error);
    }

    function field(row, name, visible, required = visible) {
        $(row).hidden = !visible;
        fields[name].disabled = !visible;
        fields[name].required = required;
    }

    function updateSend() {
        const seconds = Math.max(0, Math.ceil((countdownUntil - Date.now()) / 1000));
        send.textContent = seconds ? `${seconds} 秒后重发` : "发送验证码";
        send.disabled = busy || seconds > 0;
        if (!seconds) clearInterval(countdownTimer);
    }

    function render() {
        const signedIn = view === "account";
        const verifying = view === "2fa";
        const registering = view === "register";
        const showAuth = !signedIn && !verifying && Boolean(settings);
        const captcha = showAuth && settings.captcha_required;
        entry.classList.toggle("configured", signedIn);
        dialog.classList.toggle("member-signed-in", signedIn);
        accountPanel.setBusy(busy);
        $("member-tabs").hidden = !showAuth || !settings.registration_enabled || captcha;
        $("member-login").setAttribute("aria-pressed", String(view === "login"));
        $("member-register").setAttribute("aria-pressed", String(registering));
        form.hidden = !(verifying || (showAuth && !captcha));
        $("member-captcha").hidden = !captcha;
        $("member-account").hidden = !signedIn;
        $("member-retry").hidden = !retry;
        $("member-back").hidden = !verifying;
        field("member-email-row", "email", showAuth && !captcha);
        field("member-password-row", "password", showAuth && !captcha);
        field("member-code-row", "verify_code", registering && Boolean(settings?.email_verify_enabled));
        field("member-invite-row", "invitation_code", registering && Boolean(settings?.invitation_code_enabled));
        field("member-promo-row", "promo_code", registering && Boolean(settings?.promo_code_enabled), false);
        field("member-totp-row", "totp_code", verifying);
        field("member-agreement", "agreement", showAuth && !captcha && Boolean(settings.login_agreement_enabled));
        fields.password.autocomplete = registering ? "new-password" : "current-password";
        fields.password.minLength = registering ? 6 : 0;
        submit.textContent = verifying ? "验证并登录" : registering ? "注册并登录" : "登录";
        for (const id of ["member-login", "member-register", "member-submit", "member-sync", "member-logout", "member-retry", "member-back"]) {
            $(id).disabled = busy;
        }
        updateSend();
    }

    async function loadSettings() {
        settings = await request("settings");
        const documents = Array.isArray(settings.login_agreement_documents) ? settings.login_agreement_documents : [];
        $("member-documents").replaceChildren(...documents.filter(item => item?.title && item?.content_md).map(item => {
            const section = document.createElement("section");
            const title = document.createElement("strong");
            const content = document.createElement("p");
            title.textContent = item.title;
            content.textContent = item.content_md;
            section.append(title, content);
            return section;
        }));
        fields.agreement.checked = false;
    }

    function showAccount(account) {
        const changing = user?.id !== account.id;
        user = account;
        view = "account";
        if (changing) {
            $("member-key-status").textContent = "";
            accountPanel.setUser(account, true);
        }
        form.reset();
        countdownUntil = 0;
        retry = false;
        render();
    }

    async function showLogin() {
        user = null;
        setAuthenticated(false);
        accountPanel.reset();
        setKey("");
        if (!dialog.open) dialog.showModal();
        if (view !== "register") view = "login";
        if (!settings) await loadSettings();
        status(settings && !settings.registration_enabled ? "会员服务暂未开放注册，请使用已有账号登录。" : "");
        render();
    }

    async function sync(refreshAccount = true) {
        status(user ? "正在同步会员 API Key…" : "正在检查登录状态…");
        const data = await request("sync");
        if (disposed) return;
        if (data.user) {
            showAccount(data.user);
            setAuthenticated(true);
            setKey(data.key_status === "bound" ? data.key : "");
            status("");
            const keyNote = $("member-key-status");
            keyNote.textContent = keyStatus[data.key_status] || keyStatus.unavailable;
            keyNote.classList.toggle("error", data.key_status === "unavailable");
            if (refreshAccount) await accountPanel.refresh();
        } else if (data.requires_2fa) {
            user = null;
            accountPanel.reset();
            setKey("");
            view = "2fa";
            status("请输入身份验证器中的 6 位动态验证码。");
            render();
        } else {
            await showLogin();
        }
    }

    async function run(action, retryOnError = false) {
        if (busy || disposed) return;
        busy = true;
        retry = false;
        render();
        try {
            if (navigator.locks) await navigator.locks.request("ComfyUI-ImagesEdit.member", () => disposed ? undefined : action());
            else await action();
        } catch (error) {
            if (error.sessionExpired) {
                try { await showLogin(); } catch { retryOnError = true; }
            }
            retry = retryOnError;
            status(error instanceof TypeError ? "无法连接会员服务，请稍后重试" : error.message, true);
        } finally {
            busy = false;
            if (disposed) { channel.close(); return; }
            render();
            if (refreshPending) {
                refreshPending = false;
                setKey("");
                void restore();
            }
        }
    }

    function restore() {
        return run(sync, true);
    }

    function choose(next) {
        view = next;
        fields.password.value = "";
        status("");
        render();
        fields.email.focus();
    }

    function show() {
        if (!dialog.open) dialog.showModal();
    }

    entry.onclick = () => {
        show();
        if (!busy) void restore();
    };
    $("member-close").onclick = () => dialog.close();
    dialog.addEventListener("close", () => {
        accountPanel.stopPolling();
        fields.password.value = "";
        fields.verify_code.value = "";
        fields.totp_code.value = "";
    });
    $("member-login").onclick = () => choose("login");
    $("member-register").onclick = () => choose("register");
    $("member-retry").onclick = $("member-sync").onclick = restore;
    $("member-logout").onclick = $("member-back").onclick = () => run(async () => {
        status("正在退出登录…");
        await request("logout");
        channel.postMessage("changed");
        if (disposed) return;
        form.reset();
        view = "login";
        await showLogin();
    });
    channel.onmessage = () => {
        if (disposed) return;
        setKey("");
        if (busy) refreshPending = true;
        else void restore();
    };

    send.onclick = () => {
        if (!fields.email.reportValidity() || !fields.agreement.reportValidity()) return;
        const email = fields.email.value;
        void run(async () => {
            status("正在发送验证码…");
            const { countdown } = await request("verify", { email });
            if (disposed) return;
            countdownUntil = Date.now() + (Number(countdown) > 0 ? Number(countdown) : 60) * 1000;
            countdownTimer = setInterval(updateSend, 1000);
            status("验证码已发送，请检查邮箱。");
            if (dialog.open) setTimeout(() => fields.verify_code.focus(), 0);
        });
    };
    form.onsubmit = event => {
        event.preventDefault();
        const input = Object.fromEntries(new FormData(form));
        delete input.agreement;
        const action = view;
        void run(async () => {
            status(action === "register" ? "正在创建会员账号…" : "正在登录…");
            let data;
            try {
                data = await request(action, input);
            } catch (error) {
                if (action === "2fa" && error.status === 410) {
                    await showLogin();
                }
                throw error;
            } finally {
                fields.password.value = "";
            }
            channel.postMessage("changed");
            if (disposed) return;
            if (data.requires_2fa) {
                view = "2fa";
                status("请输入身份验证器中的 6 位动态验证码。");
                render();
                if (dialog.open) fields.totp_code.focus();
                return;
            }
            showAccount(data.user);
            await sync();
        });
    };

    return { restore, open() {
        show();
        if (!busy) void restore();
    }, dispose() {
        disposed = true;
        accountPanel.reset();
        if (!busy) channel.close();
        clearInterval(countdownTimer);
    } };
}
