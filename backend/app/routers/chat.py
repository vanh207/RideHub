"""Router xử lý Hội thoại Chatbot AI, Kho tri thức & Giới hạn lượt gọi (Chatbot API)."""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, status
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, get_current_admin
from app.core.rate_limiter import chatbot_rate_limiter
from app.crud.chat import (
    add_knowledge_entry,
    delete_knowledge_entry,
    get_conversation_history,
    lookup_user_bookings_for_chat,
    process_ai_chat_message,
    reset_conversation,
    search_vehicles_for_chat,
    update_knowledge_entry,
)
from app.db.session import get_db
from app.models.faq import FAQ
from app.models.user import User
from app.schemas.chat import (
    ChatMessageRequest,
    ChatMessageResponse,
    ConversationHistoryResponse,
    KnowledgeEntryCreate,
    KnowledgeEntryUpdate,
    KnowledgeItemResponse,
    RateLimitMeta,
    UUID4_PATTERN,
    UserBookingLookupItem,
    VehicleSearchResultItem,
)
from app.services.ai_service import ai_service
from app.services.knowledge_base import KnowledgeBaseService

router = APIRouter(prefix="/chat", tags=["AI Chatbot — Hội thoại, Kho tri thức & Rate Limit"])


@router.get(
    "/status",
    summary="Kiểm tra trạng thái AI Provider & API Key đang dùng",
)
def get_chatbot_ai_status():
    """Trả về provider AI đang kích hoạt (gemini / openai / knowledge-fallback) mà không lộ API key."""
    return ai_service.get_provider_status()


def require_admin(actor: User = Depends(get_current_user)) -> User:
    """Chỉ user có role 'admin' mới được quản lý kho tri thức."""
    if (actor.role or "").lower() != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ admin mới được quản lý kho tri thức.",
        )
    return actor


def _get_client_identifier(request: Request, session_id: str) -> str:
    """Xác định danh tính client từ session_id hoặc IP để áp dụng Rate Limiting."""
    # Ưu tiên session_id nếu có, kèm theo client IP
    client_ip = request.client.host if request.client else "127.0.0.1"
    return f"{session_id}@{client_ip}"


def _try_get_optional_user(request: Request, db: Session) -> Optional[User]:
    """Lấy user nếu có gửi token hợp lệ, nếu không có token hoặc lỗi token thì trả về None (cho phép khách vãng lai chat)."""
    from app.core.security import decode_access_token
    token = None
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ", 1)[1].strip()
    elif request:
        token = (
            request.cookies.get("ridehub_token")
            or request.cookies.get("access_token")
            or request.cookies.get("token")
        )

    if not token:
        return None

    try:
        payload = decode_access_token(token)
        subject = payload.get("sub") if payload else None
        if not subject:
            return None
        user_id = int(subject)
        return db.query(User).filter(User.id == user_id, User.status == "active").first()
    except Exception:
        return None


# ---------------------------------------------------------------------------
# 1. Gửi tin nhắn & Nhận phản hồi AI (có Rate Limiting, RAG & Tool Execution)
# ---------------------------------------------------------------------------

@router.post(
    "/message",
    response_model=ChatMessageResponse,
    summary="Gửi tin nhắn tới Chatbot AI (Tự động tra cứu Kho tri thức, Tìm xe & Tra cứu đơn chính chủ)",
)
def handle_chat_message(
    payload: ChatMessageRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    """Tiếp nhận câu hỏi của người dùng, kiểm tra hạn mức gọi, tìm kiếm tri thức, tìm xe hoặc tra cứu đơn của chính user."""
    from sqlalchemy.exc import OperationalError

    client_key = _get_client_identifier(request, payload.session_id)
    current_user = _try_get_optional_user(request, db)
    try:
        return process_ai_chat_message(payload, client_key, db, current_user=current_user)
    except OperationalError:
        ai_res = ai_service.ask_ai(payload.message, [], "")
        return ChatMessageResponse(
            sender="bot",
            message=ai_res.get("text") or "Xin chào! Tôi là trợ lý AI RideHub. Bạn muốn tìm xe hay hỏi chính sách thuê xe nào ạ?",
            detected_intent="ai_stateless_fallback",
            payload=None,
            is_escalated=False,
            ai_model=ai_res.get("model") or "ai-stateless",
            citations=[],
            rate_limit=None,
        )


# ---------------------------------------------------------------------------
# 2. Lịch sử hội thoại (Conversation History)
# ---------------------------------------------------------------------------

@router.get(
    "/conversations/{session_id}/messages",
    response_model=ConversationHistoryResponse,
    summary="Lấy toàn bộ lịch sử trò chuyện của phiên hội thoại",
)
def api_get_conversation_history(
    session_id: str = Path(..., pattern=UUID4_PATTERN, description="Mã phiên hội thoại UUID4 chuẩn RFC 4122"),
    limit: int = Query(50, ge=1, le=200, description="Số lượng tin nhắn tối đa"),
    db: Session = Depends(get_db),
):
    """Lấy danh sách các tin nhắn đã gửi giữa User và Bot/Agent trong phiên này."""
    history = get_conversation_history(session_id, db, limit)
    if not history:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy phiên trò chuyện '{session_id}'.",
        )
    return history


@router.post(
    "/conversations/{session_id}/reset",
    summary="Reset phiên hội thoại để bắt đầu lại cuộc trò chuyện mới",
)
def api_reset_conversation(
    session_id: str = Path(..., pattern=UUID4_PATTERN, description="Mã phiên hội thoại UUID4 chuẩn RFC 4122"),
    db: Session = Depends(get_db),
):
    """Xóa các tin nhắn cũ và đưa trạng thái phiên chat về AI_ACTIVE ban đầu."""
    success = reset_conversation(session_id, db)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy phiên trò chuyện '{session_id}' để reset.",
        )
    return {"message": "Phiên trò chuyện đã được làm mới thành công.", "session_id": session_id}


# ---------------------------------------------------------------------------
# 3. Trạng thái Giới hạn lượt gọi (Rate Limit Status)
# ---------------------------------------------------------------------------

@router.get(
    "/rate-limit-status",
    response_model=RateLimitMeta,
    summary="Kiểm tra hạn mức lượt gọi AI còn lại của phiên/IP",
)
def api_get_rate_limit_status(
    request: Request,
    session_id: str = Query("anonymous-session", description="Mã phiên hội thoại cần kiểm tra"),
):
    """Xem số lượt gọi Chatbot AI còn lại trong phút và trong ngày hiện tại."""
    client_key = _get_client_identifier(request, session_id)
    _, info = chatbot_rate_limiter.check(client_key)
    return RateLimitMeta(**info)


# ---------------------------------------------------------------------------
# 4. Quản lý Kho tri thức (Knowledge Base Management)
# ---------------------------------------------------------------------------

@router.get(
    "/knowledge-base",
    response_model=List[KnowledgeItemResponse],
    summary="Tìm kiếm và tra cứu trong kho tri thức của Chatbot",
)
def api_search_knowledge_base(
    q: Optional[str] = Query(None, description="Từ khóa hoặc câu hỏi cần tra cứu"),
    category: Optional[str] = Query(None, description="Nhóm tri thức: ekyc, deposit, cancel, emergency"),
    limit: int = Query(5, ge=1, le=20),
    db: Session = Depends(get_db),
):
    """Tìm kiếm các mẩu tri thức liên quan nhất dựa theo thuật toán tính điểm ngữ nghĩa/từ khóa."""
    if q:
        items = KnowledgeBaseService.search_knowledge(
            query=q,
            db=db,
            limit=limit,
            category=category,
        )
        return [
            KnowledgeItemResponse(
                id=item.id,
                category=item.category,
                category_name=item.category_name,
                question=item.question,
                answer=item.answer,
                relevance_score=item.relevance_score,
                created_at=getattr(item, "created_at", None) or None,  # FAQ model fields
            )
            for item in items
        ]

    # Nếu không truyền query -> trả về danh sách FAQ đang hoạt động
    query = db.query(FAQ).filter(FAQ.is_active == True)
    if category and category != "all":
        query = query.filter(FAQ.category == category)
    faqs = query.order_by(FAQ.display_order.asc()).limit(limit).all()
    return [KnowledgeItemResponse.model_validate(f) for f in faqs]


@router.get(
    "/knowledge-base/admin",
    response_model=List[KnowledgeItemResponse],
    summary="Lấy toàn bộ danh sách FAQ kể cả mục tạm ẩn (Chỉ Admin)",
)
def api_admin_list_knowledge_base(
    q: Optional[str] = Query(None, description="Từ khóa tìm theo câu hỏi hoặc câu trả lời"),
    category: Optional[str] = Query(None, description="Lọc theo mã nhóm tri thức"),
    is_active: Optional[bool] = Query(None, description="Lọc theo trạng thái bật/tắt"),
    limit: int = Query(100, ge=1, le=200),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    """API dành riêng cho trang Admin quản lý FAQ: trả về toàn bộ FAQ (kể cả đang tắt)."""
    query = db.query(FAQ)
    if category and category != "all":
        query = query.filter(FAQ.category == category)
    if is_active is not None:
        query = query.filter(FAQ.is_active == is_active)
    if q and q.strip():
        kw = f"%{q.strip()}%"
        query = query.filter((FAQ.question.ilike(kw)) | (FAQ.answer.ilike(kw)) | (FAQ.category_name.ilike(kw)))
    faqs = query.order_by(FAQ.display_order.asc(), FAQ.id.desc()).limit(limit).all()
    return [KnowledgeItemResponse.model_validate(f) for f in faqs]


@router.post(
    "/knowledge-base",
    response_model=KnowledgeItemResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Thêm một câu hỏi / chính sách mới vào Kho tri thức (Chỉ Admin)",
)
def api_add_knowledge_entry(
    payload: KnowledgeEntryCreate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    """Thêm tài liệu/chính sách mới vào kho tri thức để Chatbot AI học và trả lời."""
    faq = add_knowledge_entry(payload, db)
    return KnowledgeItemResponse.model_validate(faq)


@router.put(
    "/knowledge-base/{faq_id}",
    response_model=KnowledgeItemResponse,
    summary="Cập nhật một câu hỏi / chính sách trong Kho tri thức (Chỉ Admin)",
)
def api_update_knowledge_entry(
    faq_id: int,
    payload: KnowledgeEntryUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    """Cập nhật nội dung câu hỏi hoặc chính sách trong kho tri thức."""
    faq = update_knowledge_entry(faq_id, payload, db)
    if not faq:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy mục tri thức #{faq_id} để cập nhật.",
        )
    return KnowledgeItemResponse.model_validate(faq)


@router.delete(
    "/knowledge-base/{faq_id}",
    summary="Xóa một mục khỏi Kho tri thức (Chỉ Admin)",
)
def api_delete_knowledge_entry(
    faq_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    """Xóa mục tri thức theo ID."""
    success = delete_knowledge_entry(faq_id, db)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy mục tri thức #{faq_id}.",
        )
    return {"message": f"Đã xóa thành công mục tri thức #{faq_id}."}


# ---------------------------------------------------------------------------
# 5. Các API trợ lý Chatbot tìm xe & tra cứu đơn có kiểm soát
# ---------------------------------------------------------------------------

@router.get(
    "/tools/search-vehicles",
    response_model=List[VehicleSearchResultItem],
    summary="Công cụ tìm xe khả dụng cho Chatbot",
)
def api_search_vehicles_tool(
    keyword: Optional[str] = Query(None, description="Tên hãng hoặc mẫu xe"),
    vehicle_type: Optional[str] = Query(None, description="MOTORBIKE hoặc CAR"),
    max_price: Optional[float] = Query(None, description="Mức giá thuê tối đa theo ngày"),
    seats: Optional[int] = Query(None, description="Số chỗ ngồi (4, 5, 7...)"),
    limit: int = Query(5, ge=1, le=20),
    db: Session = Depends(get_db),
):
    """API tìm kiếm phương tiện có sẵn để Chatbot gợi ý cho khách thuê."""
    return search_vehicles_for_chat(
        keyword=keyword,
        vehicle_type=vehicle_type,
        max_price=max_price,
        seats=seats,
        db=db,
        limit=limit,
    )


@router.get(
    "/tools/my-bookings",
    response_model=List[UserBookingLookupItem],
    summary="Công cụ tra cứu đơn thuê có kiểm soát cho Chatbot (Chỉ trả đơn của chính user)",
)
def api_my_bookings_tool(
    booking_id: Optional[int] = Query(None, description="Mã đơn thuê cụ thể"),
    status: Optional[str] = Query(None, description="Lọc theo trạng thái đơn"),
    limit: int = Query(5, ge=1, le=20),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """API tra cứu đơn thuê có kiểm soát: CHỈ TRẢ ĐƠN CỦA CHÍNH NGƯỜI DÙNG ĐANG ĐĂNG NHẬP."""
    return lookup_user_bookings_for_chat(
        current_user_id=current_user.id,
        booking_id=booking_id,
        status_filter=status,
        db=db,
        limit=limit,
    )


# ---------------------------------------------------------------------------
# 6. Tin nhắn trực tiếp giữa Khách thuê <-> Chủ cửa hàng <-> Admin (Direct Chat)
# ---------------------------------------------------------------------------
from pydantic import BaseModel, Field
from app.models.chat import ChatConversation, ChatMessage
import time as _time


class DirectChatSendRequest(BaseModel):
    channel_id: str = Field(..., min_length=3, max_length=100)
    message: str = Field(..., min_length=1, max_length=2000)
    sender_role: str = Field(..., description="customer | store_owner | admin")
    sender_name: str = Field(..., max_length=120)
    target_role: str = Field(..., description="customer | store_owner | admin")
    target_name: Optional[str] = Field(None, max_length=120)
    customer_key: Optional[str] = Field(None, max_length=80)
    customer_name: Optional[str] = Field(None, max_length=120)
    owner_key: Optional[str] = Field(None, max_length=80)
    owner_name: Optional[str] = Field(None, max_length=120)
    owner_initials: Optional[str] = Field(None, max_length=12)
    owner_addr: Optional[str] = Field(None, max_length=255)
    vehicle_name: Optional[str] = Field(None, max_length=150)
    client_msg_id: Optional[str] = Field(None, max_length=80)
    time_ms: Optional[int] = None


def _normalize_dm_channel_id(raw_id: str) -> str:
    clean = "".join(ch if (ch.isalnum() or ch in ("_", "-")) else "_" for ch in (raw_id or "").strip())
    if not clean.startswith("dm_"):
        clean = f"dm_{clean}"
    return clean[:96]


def _serialize_direct_msg(row: ChatMessage) -> dict:
    meta = row.payload_json if isinstance(row.payload_json, dict) else {}
    ts_ms = meta.get("time_ms")
    if not ts_ms and row.created_at:
        try:
            ts_ms = int(row.created_at.timestamp() * 1000)
        except Exception:
            ts_ms = int(_time.time() * 1000)
    return {
        "id": row.id,
        "clientMsgId": meta.get("client_msg_id") or f"srv_{row.id}",
        "channelId": row.session_id,
        "senderRole": meta.get("sender_role") or ("customer" if row.sender == "USER" else "store_owner"),
        "senderName": meta.get("sender_name") or ("Khách thuê" if row.sender == "USER" else "Đối tác"),
        "targetRole": meta.get("target_role") or "",
        "targetName": meta.get("target_name") or "",
        "customerKey": meta.get("customer_key") or "",
        "customerName": meta.get("customer_name") or "",
        "ownerKey": meta.get("owner_key") or "",
        "ownerName": meta.get("owner_name") or "",
        "ownerInitials": meta.get("owner_initials") or "",
        "ownerAddr": meta.get("owner_addr") or "",
        "vehicleName": meta.get("vehicle_name") or "",
        "text": row.message,
        "time": ts_ms or int(_time.time() * 1000),
    }


@router.post(
    "/direct/send",
    summary="Gửi tin nhắn trực tiếp giữa Khách thuê, Chủ xe và Admin",
)
def api_send_direct_message(
    payload: DirectChatSendRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    channel_id = _normalize_dm_channel_id(payload.channel_id)
    current_user = _try_get_optional_user(request, db)
    sender_role = (payload.sender_role or "customer").strip().lower()
    if sender_role == "store_staff":
        sender_role = "store_owner"

    sender_name = (payload.sender_name or "").strip()
    if current_user and getattr(current_user, "full_name", None) and sender_role == (current_user.role or "").lower():
        sender_name = current_user.full_name

    conv = db.query(ChatConversation).filter(ChatConversation.session_id == channel_id).first()
    if not conv:
        conv = ChatConversation(
            session_id=channel_id,
            customer_name=(payload.customer_name or (sender_name if sender_role == "customer" else payload.target_name) or "Khách thuê")[:100],
            status="ESCALATED_TO_AGENT",
            assigned_agent=(payload.owner_name or payload.target_name or "Chủ xe / Admin")[:100],
            escalation_reason="DIRECT_ROLE_CHAT",
        )
        db.add(conv)
        db.flush()
    else:
        if payload.customer_name:
            conv.customer_name = payload.customer_name[:100]
        if payload.owner_name:
            conv.assigned_agent = payload.owner_name[:100]

    # Chống ghi trùng nếu client gửi lại cùng client_msg_id
    if payload.client_msg_id:
        recent_rows = (
            db.query(ChatMessage)
            .filter(ChatMessage.session_id == channel_id)
            .order_by(ChatMessage.id.desc())
            .limit(15)
            .all()
        )
        for existing in recent_rows:
            ex_meta = existing.payload_json if isinstance(existing.payload_json, dict) else {}
            if ex_meta.get("client_msg_id") == payload.client_msg_id:
                return {"ok": True, "message": _serialize_direct_msg(existing)}

    now_ms = payload.time_ms or int(_time.time() * 1000)
    meta = {
        "client_msg_id": payload.client_msg_id or f"dm_{now_ms}",
        "sender_role": sender_role,
        "sender_name": sender_name or "Người dùng RideHub",
        "target_role": (payload.target_role or "").strip().lower(),
        "target_name": payload.target_name or "",
        "customer_key": payload.customer_key or "",
        "customer_name": payload.customer_name or (sender_name if sender_role == "customer" else ""),
        "owner_key": payload.owner_key or "",
        "owner_name": payload.owner_name or "",
        "owner_initials": payload.owner_initials or "",
        "owner_addr": payload.owner_addr or "",
        "vehicle_name": payload.vehicle_name or "",
        "time_ms": now_ms,
    }

    msg_row = ChatMessage(
        session_id=channel_id,
        sender="USER" if sender_role == "customer" else "AGENT",
        message=payload.message.strip(),
        detected_intent="DIRECT_CHAT",
        payload_json=meta,
    )
    db.add(msg_row)
    db.commit()
    db.refresh(msg_row)
    return {"ok": True, "message": _serialize_direct_msg(msg_row)}


@router.get(
    "/direct/channels/{channel_id}/messages",
    summary="Lấy toàn bộ tin nhắn trong một kênh trò chuyện trực tiếp",
)
def api_get_direct_channel_messages(
    channel_id: str,
    db: Session = Depends(get_db),
):
    norm_id = _normalize_dm_channel_id(channel_id)
    rows = (
        db.query(ChatMessage)
        .filter(ChatMessage.session_id == norm_id)
        .order_by(ChatMessage.id.asc())
        .limit(200)
        .all()
    )
    return {
        "channelId": norm_id,
        "messages": [_serialize_direct_msg(r) for r in rows],
    }


@router.get(
    "/direct/threads",
    summary="Lấy danh sách các cuộc trò chuyện trực tiếp theo vai trò (customer / store_owner / admin)",
)
def api_get_direct_threads(
    role: str = Query("customer"),
    customer_key: Optional[str] = Query(None),
    owner_key: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    norm_role = (role or "customer").strip().lower()
    if norm_role == "store_staff":
        norm_role = "store_owner"

    convs = (
        db.query(ChatConversation)
        .filter(ChatConversation.session_id.like("dm_%"))
        .order_by(ChatConversation.updated_at.desc(), ChatConversation.id.desc())
        .limit(80)
        .all()
    )

    threads = []
    for c in convs:
        last_msg = (
            db.query(ChatMessage)
            .filter(ChatMessage.session_id == c.session_id)
            .order_by(ChatMessage.id.desc())
            .first()
        )
        if not last_msg:
            continue
        ser = _serialize_direct_msg(last_msg)
        cid = c.session_id
        s_role = ser["senderRole"]
        t_role = ser["targetRole"]

        # Phân loại kênh có thuộc về role đang xem hay không
        is_store_cust = "__store__" in cid and "__cust__" in cid
        is_store_admin = "__store__" in cid and "__admin" in cid
        is_cust_admin = "__cust__" in cid and "__admin" in cid

        include = False
        if norm_role == "admin":
            include = is_cust_admin or is_store_admin or s_role == "admin" or t_role == "admin"
        elif norm_role == "store_owner":
            include = is_store_cust or is_store_admin or s_role == "store_owner" or t_role == "store_owner"
            if include and owner_key and ser.get("ownerKey") and ser["ownerKey"] != owner_key:
                # Cho phép chủ trạm mặc định xem tất cả tin nhắn gửi tới cửa hàng trên hệ thống demo
                pass
        else:
            if customer_key and ser.get("customerKey"):
                include = ser["customerKey"] == customer_key
            else:
                include = is_store_cust or is_cust_admin or s_role == "customer" or t_role == "customer"

        if include:
            threads.append(
                {
                    "channelId": cid,
                    "customerName": ser.get("customerName") or c.customer_name or "Khách thuê",
                    "customerKey": ser.get("customerKey") or "",
                    "ownerName": ser.get("ownerName") or c.assigned_agent or "GreenRide Quận 1 (Chủ xe)",
                    "ownerKey": ser.get("ownerKey") or "greenride_q1",
                    "ownerInitials": ser.get("ownerInitials") or "GR",
                    "ownerAddr": ser.get("ownerAddr") or "45 Lý Tự Trọng, Quận 1, TP.HCM",
                    "vehicleName": ser.get("vehicleName") or "",
                    "lastMessage": ser["text"],
                    "lastSenderRole": ser["senderRole"],
                    "lastSenderName": ser["senderName"],
                    "updatedAt": ser["time"],
                }
            )

    threads.sort(key=lambda x: x["updatedAt"], reverse=True)
    return {"threads": threads}


@router.delete(
    "/direct/channels/{channel_id}",
    summary="Làm mới / xóa lịch sử một kênh trò chuyện trực tiếp",
)
def api_clear_direct_channel(
    channel_id: str,
    db: Session = Depends(get_db),
):
    norm_id = _normalize_dm_channel_id(channel_id)
    db.query(ChatMessage).filter(ChatMessage.session_id == norm_id).delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "channelId": norm_id}
