use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Customer {
    pub id: String,
    pub name: String,
    pub email: String,
    pub ltv: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmailContext {
    pub customer: Customer,
    pub amount: u64,
    pub amount_text: String,
    pub order_id: String,
    pub txn_id: String,
    pub item: String,
    pub method: String,
    pub gstin: String,
    pub payment_status: String,
    pub refund_status: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sender {
    pub name: String,
    pub email: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingEmail {
    pub id: String,
    pub channel: String,
    pub from: Sender,
    pub subject: String,
    pub body: String,
    pub received_at: String,
    pub context: EmailContext,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassifiedEmail {
    pub id: String,
    pub channel: String,
    pub from: Sender,
    pub subject: String,
    pub body: String,
    pub received_at: String,
    pub context: EmailContext,

    #[serde(rename = "type")]
    pub email_type: String,
    pub type_label: String,

    pub category: String,
    pub category_label: String,
    pub group_key: String,
    pub group_label: String,
    pub group_order: u32,

    pub aov_bucket: String,
    pub aov_label: String,
    pub ltv_segment: String,
    pub ltv_label: String,
    pub refund_status: String,
    pub refund_label: String,
    pub payment_status: String,
    pub payment_method: String,

    pub severity: String,
    pub sentiment: String,
    pub confidence: f64,
    pub confidence_pct: u32,
    pub review: bool,
    pub tags: Vec<String>,
    pub summary: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeCounts {
    pub complaints: u64,
    pub payments: u64,
    pub receipts: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub total: u64,
    pub complaints: u64,
    pub payments: u64,
    pub receipts: u64,
    pub high_severity: u64,
    pub refunds: u64,
    pub needs_review: u64,
    pub avg_confidence: u32,
    pub by_type: TypeCounts,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Simulation {
    pub running: bool,
    pub speed: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub emails: Vec<ClassifiedEmail>,
    pub stats: Stats,
    pub simulation: Simulation,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEmailPayload {
    pub email: ClassifiedEmail,
    pub stats: Stats,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlRequest {
    pub action: String,
    pub speed: Option<f64>,
}
