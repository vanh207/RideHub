from app.db.session import Base
try:
    from app.models.item import Item  # noqa: F401
except Exception:
    Item = None  # noqa: F401

from app.models.audit_log import AuditLog
from app.models.system_policy import SystemPolicy
from app.models.booking import Booking, BookingStatusHistory
from app.models.vehicle import Vehicle
from app.models.delivery import DeliveryFeeZone, DeliveryPoint
from app.models.payment import PaymentTransaction, Refund, PaymentWebhookLog
from .user import User
from .role import Role, UserRole
from .identity_document import IdentityDocument
from .driver_license import DriverLicense
from .kyc_session import KycSession, KycSessionFrame
from .rate_limit import RateLimitEvent, RateLimitLock
from .store import Store, StoreStaff
from app.models.chat import ChatConversation, ChatMessage  
from app.models.faq import FAQ  
from app.models.handover import HandoverProtocol, HandoverMedia  
from app.models.vehicle_reservation import VehicleReservation
from app.models.vehicle_schedule import VehicleSchedule
from app.models.feedback import (
    Review,
    Complaint,
    ComplaintEvidence,
    ComplaintStatusHistory,
)
