export const accountMarkup = `
<div id="member-account" hidden>
    <section class="member-card member-overview">
        <div class="member-identity"><div id="member-avatar" class="member-avatar"></div><div>
            <h3 id="member-name"></h3><p id="member-address"></p><span id="member-account-status" class="member-badge"></span>
        </div></div>
        <dl class="member-stats">
            <div class="member-balance-stat"><dt>可用余额</dt><dd id="member-balance">—</dd></div>
            <div class="member-customer-stat"><dt>客户链接</dt><dd><a id="member-customer-link" href="https://work.weixin.qq.com/kfid/kfcfaec8adebaac7072" target="_blank" rel="noopener noreferrer" aria-label="联系客服">联系客服 ↗</a></dd></div>
            <div><dt>账号并发</dt><dd id="member-concurrency">—</dd></div>
            <div><dt>用户编号</dt><dd id="member-id">—</dd></div>
        </dl>
    </section>
    <div class="member-columns">
        <div class="member-card-stack">
            <section class="member-card">
                <h3>资料与头像</h3><p>资料会同步到 Sub2API 会员账号。</p>
                <form id="member-profile-form" class="member-profile">
                    <div><div id="member-avatar-preview" class="member-avatar"></div>
                        <input id="member-avatar-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
                        <div class="member-actions"><button id="member-choose-avatar" type="button">上传头像</button><button id="member-remove-avatar" type="button">移除头像</button></div>
                    </div>
                    <div class="member-profile-fields"><label>用户名<input id="member-username" type="text" maxlength="100" required></label>
                        <button class="primary" type="submit">保存资料</button><p id="member-profile-note" class="member-note" role="status"></p></div>
                </form>
            </section>
            <section class="member-card">
                <div class="member-card-head"><h3>我的订阅</h3><button id="member-refresh-subscriptions" type="button">刷新订阅</button></div>
                <div id="member-subscriptions" class="member-list" aria-live="polite"></div>
            </section>
            <section class="member-card">
                <div class="member-card-head"><h3>充值 / 购买服务</h3><button id="member-refresh-checkout" type="button">刷新支付设置</button></div>
                <p>支付由 Sub2API 完成，到账后会自动刷新余额和订阅。</p>
                <div class="member-actions member-payment-tabs" role="group" aria-label="购买类型">
                    <button id="member-recharge" type="button" aria-pressed="true">余额充值</button>
                    <button id="member-plans" type="button" aria-pressed="false">购买套餐</button>
                </div>
                <form id="member-payment-form" hidden>
                    <label>支付方式<select id="member-payment-method" required></select></label>
                    <label id="member-amount-row">充值金额<input id="member-payment-amount" type="number" inputmode="decimal" min="0.01" max="1000000" step="0.01" required></label>
                    <label id="member-plan-row" hidden>会员套餐<select id="member-plan"></select><small id="member-plan-detail"></small></label>
                    <p id="member-payment-fee" class="member-note"></p>
                    <button class="primary" id="member-payment-submit" type="submit">创建充值订单</button>
                </form>
                <p id="member-payment-note" class="member-note" role="status"></p>
                <div id="member-payment-result" class="member-payment-result" hidden></div>
            </section>
            <section class="member-card">
                <div class="member-card-head"><h3>充值记录</h3><button id="member-refresh-orders" type="button">刷新订单</button></div>
                <div id="member-orders" class="member-list" aria-live="polite"></div>
            </section>
        </div>
        <div class="member-card-stack">
            <section class="member-card"><h3>账号信息</h3><dl class="member-details">
                <div><dt>账号角色</dt><dd id="member-role">—</dd></div>
                <div><dt>注册时间</dt><dd id="member-created">—</dd></div>
                <div><dt>累计充值</dt><dd id="member-total-recharged">—</dd></div>
            </dl></section>
            <section class="member-card"><h3>会员服务</h3><p>生图与修图权限跟随 Sub2API 的 Plus 分组。</p>
                <p id="member-key-status" class="member-note" role="status"></p>
                <div class="member-actions"><button id="member-sync" type="button">同步 API Key</button><button id="member-logout" type="button">退出登录</button></div>
                <a class="member-external" href="https://api.lumuyi.online/" target="_blank" rel="noopener noreferrer">打开 Sub2API 会员中心 ↗</a>
            </section>
        </div>
    </div>
</div>`;

const statusNames = {ACTIVE: "正常", PENDING: "待支付", CREATED: "待支付", PAID: "已支付，等待到账", RECHARGING: "到账处理中",
    COMPLETED: "已完成", EXPIRED: "已过期", CANCELLED: "已取消", FAILED: "失败", REFUNDED: "已退款"};
const methodNames = {alipay: "支付宝", alipay_direct: "支付宝", wxpay: "微信支付", wxpay_direct: "微信支付",
    stripe: "银行卡 / Stripe", airwallex: "Airwallex", easypay: "聚合支付"};
const orderState = order => String(order.status || "").toUpperCase();
const payable = order => ["PENDING", "CREATED"].includes(orderState(order));
const processing = order => payable(order) || ["PAID", "RECHARGING"].includes(orderState(order));
const statusLabel = value => statusNames[String(value).toUpperCase()] || value || "—";
const valueText = value => value === null || value === undefined || value === "" ? "—" : String(value);

function money(value, currency = "CNY") {
    if (value == null || value === "" || !Number.isFinite(Number(value))) return "—";
    const code = /^[A-Z]{3}$/.test(currency) ? currency : "CNY";
    return new Intl.NumberFormat("zh-CN", {style: "currency", currency: code, maximumFractionDigits: 4}).format(Number(value));
}

function date(value) {
    const parsed = new Date(value);
    return value && Number.isFinite(+parsed) ? parsed.toLocaleString("zh-CN", {dateStyle: "medium", timeStyle: "short"}) : "—";
}

function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
}

function httpsUrl(value) {
    if (typeof value !== "string") return "";
    try {
        const url = new URL(value, "https://api.lumuyi.online/");
        return url.protocol === "https:" && !url.username && !url.password && /^(https:\/\/|\/(?!\/))/i.test(value) ? url.href : "";
    } catch { return ""; }
}

function imageUrl(value) {
    return typeof value === "string" && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value) ? value : httpsUrl(value);
}

function image(source, label) {
    const img = node("img");
    img.alt = label;
    img.referrerPolicy = "no-referrer";
    img.src = source;
    return img;
}

function renderAvatar(element, source, initial) {
    const url = imageUrl(source);
    element.textContent = initial;
    if (!url) return;
    const img = image(url, "会员头像");
    img.onerror = () => { if (element.contains(img)) element.textContent = initial; };
    element.replaceChildren(img);
}

function note(element, text = "", failed = false) {
    element.textContent = text;
    element.classList.toggle("error", failed);
}

function row(title, detail, status, action) {
    const main = node("div");
    main.append(node("strong", title), node("small", detail));
    const result = node("div", null, "member-list-row");
    result.append(main, node("span", status, "member-badge"));
    if (action) result.append(action);
    return result;
}

export function mountMemberAccount($, request, run, syncKey) {
    const dialog = $("member-center"), panel = $("member-account");
    const profile = $("member-profile-form"), username = $("member-username"), avatarFile = $("member-avatar-file");
    const payForm = $("member-payment-form"), method = $("member-payment-method"), plan = $("member-plan");
    const amount = $("member-payment-amount"), paymentNote = $("member-payment-note"), paymentResult = $("member-payment-result");
    const subscriptionList = $("member-subscriptions"), orderList = $("member-orders");
    let account, draftAvatar, checkout, order, timer, watchUntil, kind = "balance", avatarRead = 0;

    function setUser(user, updateInputs = false) {
        if (account?.id !== user.id) { reset(); updateInputs = true; }
        account = user;
        if (updateInputs) username.value = user.username || "";
        const label = user.username || user.email || "会员";
        $("member-name").textContent = label;
        $("member-address").textContent = user.email || "";
        $("member-account-status").textContent = statusLabel(user.status || "active");
        $("member-balance").textContent = money(user.balance);
        $("member-concurrency").textContent = valueText(user.concurrency);
        $("member-id").textContent = `#${user.id}`;
        $("member-role").textContent = ({admin: "管理员", user: "会员"}[user.role] || valueText(user.role));
        $("member-created").textContent = date(user.created_at);
        $("member-total-recharged").textContent = money(user.total_recharged);
        renderAvatar($("member-avatar"), user.avatar_url, label.slice(0, 1));
        renderAvatar($("member-avatar-preview"), draftAvatar ?? user.avatar_url, label.slice(0, 1));
        $("member-remove-avatar").disabled = !(draftAvatar ?? user.avatar_url);
    }

    function reset() {
        account = draftAvatar = checkout = order = undefined;
        avatarRead++;
        stopPolling();
        watchUntil = 0;
        kind = "balance";
        profile.reset();
        payForm.reset();
        payForm.hidden = paymentResult.hidden = true;
        paymentResult.replaceChildren();
        subscriptionList.replaceChildren();
        orderList.replaceChildren();
        note($("member-profile-note"));
        note(paymentNote);
    }

    async function loadProfile() {
        const { user } = await request("account");
        setUser(user, !username.value || username.value === account?.username);
    }

    async function loadSubscriptions() {
        const { items } = await request("subscriptions");
        subscriptionList.classList.remove("error");
        subscriptionList.replaceChildren(...items.map(item => row(
            item.group?.name || item.group_name || item.name || `分组 ${valueText(item.group_id)}`,
            item.expires_at ? `到期 ${date(item.expires_at)}` : "会员订阅", statusLabel(item.status || "ACTIVE"))));
        if (!items.length) subscriptionList.textContent = "暂无订阅记录";
    }

    async function loadOrders() {
        const { items } = await request("orders");
        orderList.classList.remove("error");
        orderList.replaceChildren(...items.map(item => {
            const type = item.order_type === "subscription" ? "会员套餐" : "余额充值";
            let button;
            if (processing(item)) {
                button = node("button", "查看订单");
                button.type = "button";
                button.onclick = () => run(async () => {
                    await showOrder(item);
                    watchOrder();
                    await checkOrder(false);
                });
            }
            return row(`${type} · ${money(item.pay_amount ?? item.amount, item.currency)}`,
                `${date(item.created_at)} · ${item.out_trade_no || `#${item.id}`}`, statusLabel(item.status), button);
        }));
        if (!items.length) orderList.textContent = "暂无充值或购买记录";
    }

    function setPaymentFields() {
        const balance = kind === "balance";
        const payment = checkout?.methods[method.value];
        const selected = checkout?.plans.find(item => String(item.id) === plan.value);
        const minimum = [payment?.single_min, checkout?.global_min].map(Number).filter(n => n > 0);
        const maximum = [payment?.single_max, checkout?.global_max].map(Number).filter(n => n > 0);
        amount.min = Math.max(0.01, ...minimum);
        amount.max = Math.min(1000000, ...maximum);
        const currency = payment?.currency || "CNY";
        $("member-amount-row").firstChild.nodeValue = `充值金额（${currency}）`;
        const fee = Number(balance ? payment?.fee_rate ?? checkout?.recharge_fee_rate : payment?.fee_rate);
        const multiplier = Number(checkout?.balance_recharge_multiplier);
        const terms = [];
        if (balance && (minimum.length || maximum.length)) {
            const range = maximum.length ? `${money(amount.min, currency)}–${money(amount.max, currency)}` : `最低 ${money(amount.min, currency)}`;
            terms.push(`单笔 ${range}`);
        }
        if (fee > 0) terms.push(`手续费 ${fee}%`);
        if (balance && multiplier > 0 && multiplier !== 1) terms.push(`充值到账倍率 ×${multiplier}`);
        $("member-payment-fee").textContent = terms.join(" · ");
        $("member-plan-detail").textContent = selected?.description || "";
        $("member-payment-submit").textContent = balance ? "创建充值订单" : "创建套餐订单";
    }

    function renderCheckout() {
        const balance = kind === "balance";
        $("member-recharge").setAttribute("aria-pressed", String(balance));
        $("member-plans").setAttribute("aria-pressed", String(!balance));
        $("member-amount-row").hidden = !balance;
        $("member-plan-row").hidden = balance;
        amount.disabled = !balance;
        plan.disabled = balance;
        plan.required = !balance;
        let message = "";
        if (!method.options.length) message = "当前没有可用的支付方式。";
        else if (balance && checkout?.balance_disabled === true) message = "当前未开放余额充值。";
        else if (!balance && !plan.options.length) message = "当前没有可购买的套餐。";
        payForm.hidden = Boolean(message) || !checkout;
        note(paymentNote, message);
        setPaymentFields();
    }

    async function loadCheckout() {
        checkout = await request("checkout");
        const selectedMethod = method.value;
        const selectedPlan = plan.value;
        method.replaceChildren(...Object.entries(checkout.methods).map(([id, item]) => new Option(item.display_name || methodNames[id] || id, id)));
        plan.replaceChildren(...checkout.plans.map(item => new Option(
            `${item.name || item.group_name || "会员套餐"} · ${money(item.price, item.currency)}${item.validity_days ? ` · ${item.validity_days} ${item.validity_unit || "天"}` : ""}`, String(item.id))));
        if (checkout.methods[selectedMethod]) method.value = selectedMethod;
        if (checkout.plans.some(item => String(item.id) === selectedPlan)) plan.value = selectedPlan;
        if (checkout.balance_disabled && checkout.plans.length) kind = "subscription";
        renderCheckout();
    }

    async function showOrder(next) {
        if (order?.id === next.id) order = { ...order, ...next, pay_url: next.pay_url || order.pay_url, qr_code: next.qr_code || order.qr_code };
        else order = next;
        paymentResult.hidden = false;
        const orderNote = [order.out_trade_no || `#${order.id}`, order.expires_at && `支付截止 ${date(order.expires_at)}`].filter(Boolean).join(" · ");
        paymentResult.replaceChildren(node("strong", `订单状态 · ${statusLabel(order.status)}`), node("small", orderNote));
        if (processing(order)) {
            const check = node("button", "查询到账状态");
            check.type = "button";
            check.onclick = () => run(() => checkOrder(true));
            const actions = node("div", null, "member-actions");
            actions.append(check);
            const pay = httpsUrl(order.pay_url);
            if (pay && payable(order)) {
                const link = node("a", "打开支付页面", "member-external");
                link.href = pay;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                actions.prepend(link);
            }
            paymentResult.append(actions);
            if (order.qr_code && payable(order)) {
                const code = order.qr_code;
                const qrImage = /^data:image\//i.test(code) || /\.(png|jpe?g|gif|webp)(?:\?|$)/i.test(code) ? imageUrl(code) : "";
                const holder = node("div", null, "member-qr");
                paymentResult.append(holder);
                if (qrImage) holder.append(image(qrImage, "支付二维码"));
                else if (typeof code === "string" && code.length <= 2400) {
                    try {
                        const { qrcode } = await import("./member-qrcode.js");
                        if (holder.isConnected && paymentResult.contains(holder)) {
                            const qr = qrcode(0, "M");
                            qr.addData(code);
                            qr.make();
                            holder.append(image(qr.createDataURL(6), "支付二维码"));
                        }
                    } catch { holder.textContent = "二维码无法显示，请打开支付页面或在 Sub2API 查询订单。"; }
                }
            } else if (!pay && payable(order)) {
                paymentResult.append(node("p", "请在 Sub2API 会员中心打开此订单继续支付。"));
            }
        }
    }

    async function checkOrder(verify) {
        if (!order) return;
        const next = await request("order", { id: order.id, verify });
        if (next.status !== order.status || verify) await showOrder(next);
        if (orderState(next) === "COMPLETED") {
            stopPolling();
            await loadProfile();
            await loadSubscriptions();
            await loadOrders();
            note(paymentNote, "支付已完成，余额和订阅已刷新。");
            if (order?.order_type === "subscription") await syncKey();
        } else if (!processing(next)) {
            stopPolling();
            await loadOrders();
        }
    }

    function stopPolling() { clearTimeout(timer); }
    function schedulePoll() {
        stopPolling();
        if (!dialog.open || !order || !processing(order) || Date.now() >= watchUntil) return;
        timer = setTimeout(async () => {
            try {
                if (dialog.open) await run(() => checkOrder(false));
            } finally {
                schedulePoll();
            }
        }, 5000);
    }
    function watchOrder() {
        watchUntil = Date.now() + 10 * 60_000;
        schedulePoll();
    }

    async function refresh() {
        if (!account || !dialog.open) return;
        const operations = [
            [loadProfile, $("member-profile-note")], [loadSubscriptions, subscriptionList],
            [loadCheckout, paymentNote], [loadOrders, orderList],
        ];
        for (const [load, element] of operations) {
            try { await load(); }
            catch (error) {
                if (error.sessionExpired) throw error;
                note(element, error.message, true);
            }
            if (!dialog.open) return;
        }
        schedulePoll();
    }

    function guarded(element, action) {
        return run(async () => {
            try { await action(); }
            catch (error) {
                if (error.sessionExpired) throw error;
                note(element, error.message, true);
            }
        });
    }

    $("member-choose-avatar").onclick = () => avatarFile.click();
    avatarFile.onchange = () => {
        const file = avatarFile.files[0];
        avatarFile.value = "";
        if (!file || !account) return;
        if (file.size > 5 * 1024 * 1024) { note($("member-profile-note"), "头像不能超过 5 MB", true); return; }
        if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { note($("member-profile-note"), "请选择 PNG、JPG、WebP 或 GIF 图片", true); return; }
        const read = ++avatarRead;
        const reader = new FileReader();
        reader.onload = () => {
            if (read !== avatarRead) return;
            draftAvatar = reader.result;
            setUser(account);
            note($("member-profile-note"), "点击保存资料以更新头像。");
        };
        reader.onerror = () => { if (read === avatarRead) note($("member-profile-note"), "无法读取头像文件", true); };
        reader.readAsDataURL(file);
    };
    $("member-remove-avatar").onclick = () => {
        avatarRead++;
        draftAvatar = "";
        setUser(account);
        note($("member-profile-note"), "点击保存资料以移除头像。");
    };
    profile.onsubmit = event => {
        event.preventDefault();
        if (!username.value.trim()) { note($("member-profile-note"), "请输入用户名", true); return; }
        const fields = { username: username.value.trim(), avatar: draftAvatar };
        void guarded($("member-profile-note"), async () => {
            note($("member-profile-note"), "正在保存…");
            const { user } = await request("profile", fields);
            draftAvatar = undefined;
            setUser(user, true);
            note($("member-profile-note"), "资料已保存。");
        });
    };
    $("member-refresh-subscriptions").onclick = () => guarded(subscriptionList, loadSubscriptions);
    $("member-refresh-checkout").onclick = () => guarded(paymentNote, loadCheckout);
    $("member-refresh-orders").onclick = () => guarded(orderList, loadOrders);
    $("member-recharge").onclick = () => { kind = "balance"; renderCheckout(); };
    $("member-plans").onclick = () => { kind = "subscription"; renderCheckout(); };
    method.onchange = plan.onchange = setPaymentFields;
    payForm.onsubmit = event => {
        event.preventDefault();
        const fields = { order_type: kind, payment_type: method.value, amount: amount.value };
        if (kind === "subscription") {
            fields.plan_id = plan.value;
            fields.amount = checkout.plans.find(item => String(item.id) === plan.value)?.price;
        }
        void guarded(paymentNote, async () => {
            note(paymentNote, "正在创建支付订单…");
            await showOrder(await request("create-order", fields));
            note(paymentNote, "订单已创建，请完成支付。");
            watchOrder();
            await loadOrders();
        });
    };
    return { setUser, reset, refresh, stopPolling, setBusy(busy) { panel.inert = busy; } };
}
