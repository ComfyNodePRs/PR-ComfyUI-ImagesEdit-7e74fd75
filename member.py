import asyncio
from base64 import b64decode
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from io import BytesIO
from math import isfinite
import re

from aiohttp import ClientError, ClientSession, ClientTimeout, FormData, web
from PIL import Image

from .gpt import API_URL


ROUTE = "/images-edit/member"
MEMBER_URL = API_URL.removesuffix("/v1") + "/api/v1"
ACCESS = "images_edit_access"
REFRESH = "images_edit_refresh"
TWO_FACTOR = "images_edit_2fa"
KEY_NAME = "ImagesEdit-ComfyUI"
POSITIVE_ID = re.compile(r"[1-9][0-9]{0,18}")
KEY = re.compile(r"[!-~]{1,512}")
AVATAR_FORMATS = {"image/png": ("PNG", "png"), "image/jpeg": ("JPEG", "jpg"),
                  "image/webp": ("WEBP", "webp"), "image/gif": ("GIF", "gif")}
ACCOUNT_ACTIONS = {"account", "profile", "subscriptions", "checkout", "orders", "create-order", "order"}


class MemberError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


def reply(data, status=200):
    return web.json_response(data, status=status, headers={"Cache-Control": "no-store"})


async def upstream(session, method, endpoint, *, token=None, body=None, upload=None, params=None, idempotency=None):
    headers = {"Accept": "application/json", "Accept-Language": "zh-CN,zh;q=0.9"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if idempotency:
        headers["Idempotency-Key"] = idempotency
    try:
        async with session.request(method, f"{MEMBER_URL}/{endpoint}", headers=headers,
                                   json=body, data=upload, params=params, allow_redirects=False) as response:
            status = response.status
            data = await response.json(content_type=None)
    except (ClientError, asyncio.TimeoutError) as exc:
        raise MemberError("无法连接会员服务，请稍后重试") from exc
    except ValueError as exc:
        raise MemberError("会员服务返回了无效响应") from exc
    if not isinstance(data, dict) or not 200 <= status < 300 or data.get("code") not in (0, "0"):
        if status == 429:
            raise MemberError("操作过于频繁，请稍后重试", 429)
        if status in (400, 401, 403, 404, 405, 409, 413, 422) and isinstance(data, dict):
            message = data.get("message") or data.get("reason") or "会员服务拒绝了请求"
            message = str(message)
            secrets = [token]
            if body:
                secrets.extend(body.get(field) for field in ("password", "refresh_token", "temp_token", "totp_code", "verify_code"))
            for secret in secrets:
                if secret:
                    message = message.replace(secret, "[已隐藏]")
            raise MemberError(message[:250], status)
        raise MemberError("会员服务暂时无法处理请求，请稍后重试")
    return data.get("data")


def user_view(data):
    if isinstance(data, dict):
        user = data.get("user", data)
        if isinstance(user, dict) and POSITIVE_ID.fullmatch(str(user.get("id"))):
            if user.get("status") not in (None, "", "active"):
                raise MemberError("当前会员账号不可用", 403)
            return {"id": str(user["id"]), "email": str(user.get("email") or ""),
                    "username": str(user.get("username") or ""), "status": user.get("status"),
                    "avatar_url": user.get("avatar_url") or user.get("avatarUrl") or "",
                    "created_at": user.get("created_at") or user.get("createdAt"),
                    **{field: user.get(field) for field in ("role", "balance", "concurrency", "total_recharged")}}
    raise MemberError("会员服务没有返回有效的账号信息")


def set_cookie(request, response, name, value, max_age=None):
    secure = request.secure or request.headers.get("Origin", "").startswith("https://")
    # An omitted Path scopes cookies to this route's directory, including ComfyUI's /api prefix.
    response.set_cookie(name, value, path="", httponly=True, secure=secure,
                        samesite="Strict", max_age=max_age)


def clear_cookies(response):
    for name in (ACCESS, REFRESH, TWO_FACTOR):
        response.del_cookie(name, path="")
    return response


def set_session(request, response, data, access, refresh):
    response.del_cookie(TWO_FACTOR, path="")
    expires = data.get("expires_in")
    set_cookie(request, response, ACCESS, access, expires if refresh and type(expires) is int and expires > 0 else None)
    if refresh:
        set_cookie(request, response, REFRESH, refresh, 30 * 24 * 3600)
    else:
        response.del_cookie(REFRESH, path="")
    return response


def access_token(data):
    token = data.get("access_token") if isinstance(data, dict) else None
    if not isinstance(token, str) or not token:
        raise MemberError("会员服务没有返回登录凭据")
    return token


async def read_session(request, session):
    access = request.cookies.get(ACCESS)
    refresh = request.cookies.get(REFRESH)
    if access:
        try:
            user = user_view(await upstream(session, "GET", "auth/me", token=access))
        except MemberError as exc:
            if exc.status not in (401, 403):
                raise
        else:
            return user, access, None
    if refresh:
        try:
            data = await upstream(session, "POST", "auth/refresh", body={"refresh_token": refresh})
            access = access_token(data)
            user = user_view(await upstream(session, "GET", "auth/me", token=access))
        except MemberError as exc:
            if exc.status not in (400, 401, 403):
                raise
        else:
            return user, access, data
    return None, None, None


def usable_key(item, group_id, user_id):
    if not isinstance(item, dict) or item.get("status") != "active" or str(item.get("group_id")) != group_id:
        return False
    if "user_id" in item and str(item["user_id"]) != user_id:
        return False
    raw = item.get("key")
    if not POSITIVE_ID.fullmatch(str(item.get("id"))) or not isinstance(raw, str) or not KEY.fullmatch(raw) or "*" in raw:
        return False
    try:
        expires = item.get("expires_at")
        if expires and datetime.fromisoformat(expires) <= datetime.now(timezone.utc):
            return False
        quota, used = float(item.get("quota") or 0), float(item.get("quota_used") or 0)
    except (TypeError, ValueError, OverflowError):
        return False
    return isfinite(quota) and isfinite(used) and (quota == 0 or 0 <= used < quota)


async def image_key(session, access, user_id):
    groups = await upstream(session, "GET", "groups/available", token=access)
    if not isinstance(groups, list):
        raise MemberError("无法读取会员分组")
    plus = {str(group.get("id")): group for group in groups if isinstance(group, dict)
            and str(group.get("name", "")).strip().casefold() == "plus"
            and group.get("status", "active") == "active" and POSITIVE_ID.fullmatch(str(group.get("id")))}
    if len(plus) > 1:
        raise MemberError("Plus 分组配置不唯一，请联系会员服务")
    if not plus:
        return {"key_status": "no_plus"}
    group_id, group = next(iter(plus.items()))
    if group.get("allow_image_generation") is False:
        return {"key_status": "images_disabled"}

    async def active_key():
        params = {"group_id": group_id, "status": "active", "page_size": 100,
                  "sort_by": "id", "sort_order": "asc"}
        for page in range(1, 101):
            data = await upstream(session, "GET", "keys", token=access,
                                   params={**params, "page": page})
            items = data.get("items") if isinstance(data, dict) else data
            if not isinstance(items, list):
                raise MemberError("无法读取会员 API Key 列表")
            for item in items:
                if usable_key(item, group_id, user_id):
                    return item
            pages = data.get("pages") if isinstance(data, dict) else None
            if not items or (page >= pages if isinstance(pages, int) else len(items) < 100):
                break
        else:
            raise MemberError("会员 API Key 列表超出同步范围")
        return None

    key = await active_key()
    if key:
        return {"key_status": "bound", "key": key["key"]}

    idempotency = "images-edit-comfyui-" + sha256(f"{user_id}:{group_id}".encode()).hexdigest()
    created = await upstream(session, "POST", "keys", token=access, idempotency=idempotency,
                             body={"name": KEY_NAME, "group_id": int(group_id)})
    # The list endpoint is the normal binding source. The create response is
    # retained as a fallback while the new key becomes visible in the list.
    key = await active_key() or (created if usable_key(created, group_id, user_id) else None)
    if not key:
        raise MemberError("新建的会员 API Key 暂不可用，请稍后同步")
    return {"key_status": "bound", "key": key["key"]}


def records(data, limit):
    items = data.get("items") if isinstance(data, dict) else data
    if not isinstance(items, list):
        raise MemberError("会员服务未返回有效列表")
    return [item for item in items[:limit] if isinstance(item, dict)]


async def profile_view(session, access, fallback):
    try:
        data = await upstream(session, "GET", "user/profile", token=access)
    except MemberError as exc:
        if exc.status not in (404, 405):
            raise
        return fallback
    return user_view(data)


def avatar_upload(value):
    if len(value) > 7_000_000:
        raise MemberError("头像不能超过 5 MB", 413)
    match = re.fullmatch(r"data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)", value)
    if not match:
        raise MemberError("请选择 PNG、JPG、WebP 或 GIF 图片", 400)
    mime, encoded = match.groups()
    image_format, extension = AVATAR_FORMATS[mime]
    try:
        data = b64decode(encoded, validate=True)
        if len(data) > 5 * 1024 * 1024:
            raise MemberError("头像不能超过 5 MB", 413)
        with Image.open(BytesIO(data), formats=[image_format]) as image:
            image.verify()
    except (ValueError, OSError, Image.DecompressionBombError) as exc:
        raise MemberError("头像图片无法读取", 400) from exc
    form = FormData()
    form.add_field("avatar", data, filename=f"avatar.{extension}", content_type=mime)
    return form


def select_fields(source, fields):
    return {key: source[key] for key in fields.split() if key in source}


async def checkout_info(session, access):
    data = await upstream(session, "GET", "payment/checkout-info", token=access)
    if not isinstance(data, dict):
        raise MemberError("无法读取支付设置")
    methods = data.get("methods")
    plans = data.get("plans")
    return {
        **select_fields(data, "global_min global_max balance_disabled balance_recharge_multiplier recharge_fee_rate"),
        "methods": {name: select_fields(value, "currency display_name single_min single_max fee_rate")
                    for name, value in methods.items()
                    if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name) and isinstance(value, dict) and value.get("available") is not False}
        if isinstance(methods, dict) else {},
        "plans": [select_fields(plan, "id name group_name description price currency validity_days validity_unit") for plan in plans[:200]
                  if isinstance(plan, dict) and plan.get("for_sale") is not False and POSITIVE_ID.fullmatch(str(plan.get("id")))]
        if isinstance(plans, list) else [],
    }


def order_view(data, user_id, expected_id=None):
    if not isinstance(data, dict):
        raise MemberError("会员服务没有返回有效的支付订单")
    order_id = str(data.get("order_id") or data.get("id"))
    if not POSITIVE_ID.fullmatch(order_id) or (expected_id is not None and order_id != expected_id):
        raise MemberError("支付订单编号无效")
    if "user_id" in data and str(data["user_id"]) != user_id:
        raise MemberError("无法读取此支付订单", 403)
    return {"id": order_id, **select_fields(data, "status amount pay_amount currency order_type created_at expires_at out_trade_no pay_url qr_code")}


def payment_amount(value):
    try:
        amount = Decimal(str(value))
    except InvalidOperation as exc:
        raise MemberError("请输入有效的支付金额", 400) from exc
    if not amount.is_finite() or not 0 < amount <= 1_000_000 or amount.as_tuple().exponent < -2:
        raise MemberError("请输入大于 0 的金额，最多两位小数", 400)
    return amount


async def account_action(session, access, user, action, fields, user_agent):
    if action == "account":
        return {"user": await profile_view(session, access, user)}
    if action == "profile":
        username = fields.get("username")
        avatar = fields.get("avatar")
        if username is not None and (not isinstance(username, str) or not 0 < len(username.strip()) <= 100):
            raise MemberError("用户名须为 1 至 100 个字符", 400)
        if avatar is not None and not isinstance(avatar, str):
            raise MemberError("头像格式无效", 400)
        upload = avatar_upload(avatar) if avatar else None
        if username is not None and username.strip() != user["username"]:
            await upstream(session, "PUT", "user", token=access, body={"username": username.strip()})
        if upload is not None:
            await upstream(session, "POST", "user/avatar", token=access, upload=upload)
        elif avatar == "":
            await upstream(session, "DELETE", "user/avatar", token=access)
        return {"user": await profile_view(session, access, user)}
    if action == "subscriptions":
        data = await upstream(session, "GET", "subscriptions", token=access)
        return {"items": records(data, 100)}
    if action == "checkout":
        return await checkout_info(session, access)
    if action == "orders":
        data = await upstream(session, "GET", "payment/orders/my", token=access, params={"page": 1, "page_size": 20})
        return {"items": [order_view(item, user["id"]) for item in records(data, 20)]}
    if action == "order":
        order_id = str(fields.get("id"))
        if not POSITIVE_ID.fullmatch(order_id):
            raise MemberError("订单编号无效", 400)
        data = await upstream(session, "GET", f"payment/orders/{order_id}", token=access)
        order = order_view(data, user["id"], order_id)
        if fields.get("verify") is True and str(order.get("status")).upper() in ("PENDING", "CREATED") and order.get("out_trade_no"):
            verified = await upstream(session, "POST", "payment/orders/verify", token=access,
                                      body={"out_trade_no": order["out_trade_no"]})
            order = {**order, **order_view(verified, user["id"], order_id)}
        return order

    kind = fields.get("order_type")
    method = fields.get("payment_type")
    if kind not in ("balance", "subscription") or not isinstance(method, str):
        raise MemberError("请选择充值方式或套餐", 400)
    amount = payment_amount(fields.get("amount"))
    checkout = await checkout_info(session, access)
    payment = checkout["methods"].get(method)
    if payment is None:
        raise MemberError("此支付方式暂不可用，请刷新支付设置", 400)
    body = {"amount": float(amount), "payment_type": method, "order_type": kind,
            "is_mobile": "Mobile" in user_agent, "payment_source": "hosted_redirect"}
    if kind == "subscription":
        plan_id = str(fields.get("plan_id"))
        selected = next((plan for plan in checkout["plans"] if str(plan["id"]) == plan_id), None)
        if selected is None or payment_amount(selected.get("price")) != amount:
            raise MemberError("套餐或价格已更新，请刷新支付设置后重试", 409)
        body["plan_id"] = int(plan_id)
    elif checkout.get("balance_disabled") is True:
        raise MemberError("当前未开放余额充值", 400)
    data = await upstream(session, "POST", "payment/orders", token=access, body=body)
    return order_view(data, user["id"])

async def member_request(request):
    # Match the browser origin even when ComfyUI's optional CORS middleware is enabled.
    origin = request.headers.get("Origin")
    site = request.headers.get("Sec-Fetch-Site")
    origins = {f"{request.scheme}://{request.host}"}
    if site == "same-origin":
        origins.add(f"https://{request.host}")
    if (request.headers.get("X-ImagesEdit-Member") != "1"
            or site not in (None, "same-origin") or (origin and origin not in origins)):
        return reply({"error": "请从图像工作台使用会员中心"}, 403)
    action = request.match_info["action"]
    try:
        async with ClientSession(timeout=ClientTimeout(total=12)) as session:
            if action == "settings":
                data = await upstream(session, "GET", "settings/public")
                if not isinstance(data, dict):
                    raise MemberError("无法读取会员注册设置")
                fields = ("registration_enabled", "email_verify_enabled", "invitation_code_enabled", "promo_code_enabled",
                          "login_agreement_enabled", "login_agreement_documents")
                return reply({**{field: data.get(field) for field in fields}, "captcha_required": any(
                    data.get(field) for field in ("turnstile_enabled", "tencent_captcha_enabled", "aliyun_captcha_enabled"))})
            if action == "sync":
                if request.cookies.get(TWO_FACTOR):
                    return reply({"requires_2fa": True})
                if not (request.cookies.get(ACCESS) or request.cookies.get(REFRESH)):
                    return reply({"user": None})
                user, access, renewed = await read_session(request, session)
                if not user:
                    return clear_cookies(reply({"user": None}))
                result = {"user": user}
                try:
                    async with asyncio.timeout(30):
                        result.update(await image_key(session, access, user["id"]))
                except (MemberError, asyncio.TimeoutError):
                    result["key_status"] = "unavailable"
                response = reply(result)
                if renewed is not None:
                    set_session(request, response, renewed, access, renewed.get("refresh_token") or request.cookies.get(REFRESH))
                return response
            if action == "logout":
                refresh = request.cookies.get(REFRESH)
                if refresh:
                    try:
                        await upstream(session, "POST", "auth/logout", body={"refresh_token": refresh})
                    except MemberError:
                        pass
                return clear_cookies(reply({"user": None}))
            if action not in ACCOUNT_ACTIONS and action not in ("login", "register", "verify", "2fa"):
                return reply({"error": "未知会员操作"}, 404)
            try:
                fields = await request.json()
            except (ValueError, UnicodeError):
                return reply({"error": "会员表单格式无效"}, 400)
            if not isinstance(fields, dict):
                return reply({"error": "会员表单格式无效"}, 400)
            if action in ACCOUNT_ACTIONS:
                user, access, renewed = await read_session(request, session)
                if user is None:
                    return clear_cookies(reply({"error": "请重新登录会员账号", "session_expired": True}, 401))
                try:
                    result = await account_action(session, access, user, action, fields, request.headers.get("User-Agent", ""))
                    response = reply(result)
                except MemberError as exc:
                    response = reply({"error": str(exc)}, exc.status)
                if renewed is not None:
                    set_session(request, response, renewed, access, renewed.get("refresh_token") or request.cookies.get(REFRESH))
                return response
            if action == "2fa":
                pending = request.cookies.get(TWO_FACTOR)
                if not pending:
                    raise MemberError("两步验证已过期，请重新登录", 410)
                code = fields.get("totp_code")
                if not isinstance(code, str) or not re.fullmatch(r"[0-9]{6}", code):
                    raise MemberError("请输入 6 位动态验证码", 400)
                data = await upstream(session, "POST", "auth/login/2fa", body={"temp_token": pending, "totp_code": code})
            else:
                email = fields.get("email")
                if not isinstance(email, str) or not 0 < len(email.strip()) <= 320:
                    raise MemberError("请输入有效的邮箱地址", 400)
                body = {"email": email.strip()}
                if action == "verify":
                    result = await upstream(session, "POST", "auth/send-verify-code", body=body)
                    return reply({"countdown": result.get("countdown", 60) if isinstance(result, dict) else 60})
                password = fields.get("password")
                if not isinstance(password, str) or not 0 < len(password) <= 1024:
                    raise MemberError("请输入有效的密码", 400)
                body["password"] = password
                if action == "register":
                    body.update({key: fields[key].strip() for key in ("verify_code", "invitation_code", "promo_code")
                                 if isinstance(fields.get(key), str) and fields[key].strip()})
                data = await upstream(session, "POST", f"auth/{action}", body=body)
            if isinstance(data, dict) and data.get("requires_2fa") is True and data.get("temp_token"):
                response = clear_cookies(reply({"requires_2fa": True}))
                set_cookie(request, response, TWO_FACTOR, data["temp_token"], 600)
                return response
            access = access_token(data)
            user = user_view(data if data.get("user") else await upstream(session, "GET", "auth/me", token=access))
            return set_session(request, reply({"user": user}), data, access, data.get("refresh_token"))
    except MemberError as exc:
        return reply({"error": str(exc)}, exc.status)


def register_member_routes(routes):
    routes.post(ROUTE + "/{action}")(member_request)
