export type PurchaseReconciliationDecision =
  | "CANCEL"
  | "DECREASE"
  | "KEEP"
  | "INCREASE"
  | "REVIEW";

export type PurchaseReconciliationDataCompleteness =
  | "COMPLETE"
  | "PRELIMINARY_NO_SALES_HISTORY"
  | "PRELIMINARY_NO_SUPPLIER"
  | "PRELIMINARY_NO_HISTORY_AND_NO_SUPPLIER"
  | "INCOMPLETE";

export interface PurchaseReconciliationProposal {
  proposalId: string;
  itemType: "INGREDIENT" | "PRODUCT";
  itemId: string;
  purchaseRequestId: string;
  purchaseRequestNumber?: string | null;
  purchaseRequestStatus: "PENDING" | "APPROVED" | "SENT";
  availableStock: string;
  minThreshold: string;
  recalculatedDemandBase: string | null;
  currentPrQuantityBase: string | null;
  recommendedQuantityBase: string | null;
  baseUnit: string | null;
  inboundQuantityBase: string | null;
  inboundEvidence: "NONE" | "CONFIRMATION_PRESENT" | "UNCONFIRMED";
  decision: PurchaseReconciliationDecision;
  canCancelEntirePr: boolean;
  multiItemPr: boolean;
  reason: string;
  dataCompleteness: PurchaseReconciliationDataCompleteness;
  evaluatedAt: string;
  graphId: string | null;
  batchId: string | null;
  scanSessionId: string | null;
  stateVersion: string;
  isStale: boolean;
  staleReason?: string;
}

export type PurchaseRequestStatus =
  | "PENDING"
  | "APPROVED"
  | "SENT"
  | "RECEIVED"
  | "COMPLETED"
  | "REJECTED"
  | "MERGED";

export type PurchaseRequestPaymentStatus = "UNPAID" | "PAID";

export interface PurchaseRequestItem {
  id: string;
  inventoryId?: string | null;
  ingredientId?: string | null;
  expiryClassification?: string | null; expiryClassificationRequired?: boolean;
  productId?: string | null;
  productName: string;
  productSku?: string | null;
  categoryName?: string | null;
  quantity: number;
  quantityReceived?: number | null;
  unitPrice?: number | null;
  subtotal?: number | null;
  notes?: string | null;
  purchaseQuantity?: number | null;
  purchaseUnit?: string | null;
  conversionQuantity?: number | null;
  conversionTargetUnit?: string | null;
  convertedQuantity?: number | null;
  inventoryUnit?: string | null;
  conversionMissing?: boolean;
  originStatus?: PurchaseRequestOriginStatus;
  productPendingDelete?: boolean;
}

export type PurchaseRequestOriginStatus = 'DIRECT' | 'INHERITED' | 'MANUAL' | 'UNAVAILABLE';

export interface PurchaseRequestAgentOrigin {
  lineItemId: string;
  sourceItemId: string;
  auditId: string;
  graphId: string;
  actionGraphId: string | null;
  scanSessionId: string | null;
  analyzedAt?: string | null;
  sourceType: 'DIRECT' | 'INHERITED';
}

export interface PurchaseRequestEmailDraft {
  to: string;
  subject: string;
  body: string;
  status: string;
}

export interface PurchaseRequest {
  id: string;
  requestNumber?: string;
  status: PurchaseRequestStatus;
  mergedRequestId?: string | null;
  sourceRequestIds?: string[];
  legacyAggregation?: { requestId: string; reason: string; purchaseRequestIds: string[] } | null;
  reason?: string;
  aiReason?: string;
  ai_reason?: string;
  agentExplanation?: string;
  displayReasoning?: string;
  reconciliationProposal?: PurchaseReconciliationProposal | null;
  notes?: string | null;
  aiGenerated?: boolean;
  agentOrigins?: PurchaseRequestAgentOrigin[];
  totalAmount?: number;
  emailContent?: string;
  email_content?: string;
  emailTo?: string;
  emailSubject?: string;
  emailBody?: string;
  emailStatus?: string;
  emailDraft?: PurchaseRequestEmailDraft;
  emailSentAt?: string;
  sentAt?: string;
  supplierEmail?: string;
  retryCount?: number;
  lastEmailError?: string | null;
  receivedAt?: string | null;
  paymentStatus?: PurchaseRequestPaymentStatus;
  paidAt?: string | null;
  paymentNote?: string | null;
  receivedAmount?: number;
  amountPaid?: number;

  suggestedQuantity?: number;
  suggested_quantity?: number;
  purchaseQuantity?: number | null;
  purchaseUnit?: string | null;
  conversionQuantity?: number | null;
  conversionTargetUnit?: string | null;
  convertedQuantity?: number | null;
  inventoryUnit?: string | null;
  conversionMissing?: boolean;

  items?: PurchaseRequestItem[];

  product?: {
    id: string;
    name: string;
  };
  supplier?: {
    id: string;
    name: string;
    email: string;
    status?: string;
  };
  supplierId?: string;
  supplierHoldReason?: string | null;
  requester?: { id: string; name: string; email: string } | null;
  approver?: { id: string; name: string; email: string } | null;
  approvedAt?: string | null;
  createdAt?: string;
  created_at?: string;
  updatedAt?: string;
}
