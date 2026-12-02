use crate::model::{Customer, EmailContext, IncomingEmail, Sender};
use chrono::{Duration, Local, Utc};
use rand::prelude::*;
use std::sync::atomic::{AtomicU64, Ordering};

const CUSTOMERS: &[(&str, &str, &str, u64)] = &[
    ("c-1001", "Aarav Mehta", "aarav.mehta@example.com", 148500),
    ("c-1002", "Priya Sharma", "priya.sharma@example.com", 64200),
    ("c-1003", "Rohan Verma", "rohan.verma@example.com", 38400),
    ("c-1004", "Ananya Iyer", "ananya.iyer@example.com", 21800),
    ("c-1005", "Kabir Singh", "kabir.singh@example.com", 96500),
    ("c-1006", "Meera Nair", "meera.nair@example.com", 14200),
    ("c-1007", "Vivaan Gupta", "vivaan.gupta@example.com", 3100),
    ("c-1008", "Ishita Rao", "ishita.rao@example.com", 52300),
    ("c-1009", "Aditya Joshi", "aditya.joshi@example.com", 7600),
    ("c-1010", "Saanvi Desai", "saanvi.desai@example.com", 119800),
    ("c-1011", "Arjun Kapoor", "arjun.kapoor@example.com", 2400),
    ("c-1012", "Neha Bhatt", "neha.bhatt@example.com", 18700),
];

const ITEMS: &[&str] = &[
    "wireless earbuds",
    "running shoes",
    "coffee machine",
    "office chair",
    "skincare kit",
    "mechanical keyboard",
    "smart watch",
    "travel backpack",
    "protein powder",
    "desk lamp",
    "noise-cancelling headphones",
    "yoga mat",
];

const METHODS: &[&str] = &[
    "UPI",
    "Credit Card",
    "Debit Card",
    "Net Banking",
    "Cash on Delivery",
    "Wallet",
];

static COUNTER: AtomicU64 = AtomicU64::new(0);

struct GenCtx {
    customer: Customer,
    amount: u64,
    amount_text: String,
    order_id: String,
    txn_id: String,
    txn_id2: String,
    item: String,
    method: String,
    gstin: String,
    order_date: String,
}

struct Draft {
    subject: String,
    body: String,
    payment_status: String,
    refund_status: String,
    method: Option<String>,
}

fn draft(subject: String, body: String) -> Draft {
    Draft {
        subject,
        body,
        payment_status: "success".to_string(),
        refund_status: "none".to_string(),
        method: None,
    }
}

fn gstin(rng: &mut ThreadRng) -> String {
    let letters = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let mut mid = String::new();
    for _ in 0..5 {
        mid.push(letters[rng.gen_range(0..26)] as char);
    }
    format!(
        "27{}{:04}F1Z{}",
        mid,
        rng.gen_range(0..10000u32),
        rng.gen_range(1..10u32)
    )
}

fn random_amount(rng: &mut ThreadRng) -> u64 {
    let r: f64 = rng.gen_range(0.0..1.0);
    if r < 0.18 {
        rng.gen_range(149..500)
    } else if r < 0.48 {
        rng.gen_range(500..2000)
    } else if r < 0.73 {
        rng.gen_range(2000..5000)
    } else if r < 0.88 {
        rng.gen_range(5000..10000)
    } else {
        rng.gen_range(10000..46000)
    }
}

pub fn format_inr(amount: u64) -> String {
    let s = amount.to_string();
    if s.len() <= 3 {
        return format!("₹{}", s);
    }
    let (head, tail) = s.split_at(s.len() - 3);
    let head_len = head.len();
    let mut out = String::new();
    for (idx, ch) in head.chars().enumerate() {
        if idx > 0 && (head_len - idx) % 2 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    format!("₹{},{}", out, tail)
}

fn build_context(rng: &mut ThreadRng) -> GenCtx {
    let (id, name, email, ltv) = CUSTOMERS[rng.gen_range(0..CUSTOMERS.len())];
    let customer = Customer {
        id: id.to_string(),
        name: name.to_string(),
        email: email.to_string(),
        ltv,
    };
    let amount = random_amount(rng);
    let order_date = (Local::now() - Duration::days(rng.gen_range(3..17)))
        .format("%d %b")
        .to_string();
    GenCtx {
        customer,
        amount,
        amount_text: format_inr(amount),
        order_id: format!("ORD-{}", rng.gen_range(100000..1000000)),
        txn_id: format!("TXN{}", rng.gen_range(1_000_000_000u64..10_000_000_000u64)),
        txn_id2: format!("TXN{}", rng.gen_range(1_000_000_000u64..10_000_000_000u64)),
        item: ITEMS[rng.gen_range(0..ITEMS.len())].to_string(),
        method: METHODS[rng.gen_range(0..METHODS.len())].to_string(),
        gstin: gstin(rng),
        order_date,
    }
}

fn t_delivery_delay(c: &GenCtx) -> Draft {
    draft(
        format!("Where is my order {}?", c.order_id),
        format!(
            "Hi team,\n\nI placed order {} ({}) on {} and the delivery date was yesterday. The tracking has not moved in 4 days. Could you please tell me where my parcel is?\n\nThis is getting frustrating.\n\n{}",
            c.order_id, c.item, c.order_date, c.customer.name
        ),
    )
}

fn t_damaged_item(c: &GenCtx) -> Draft {
    let mut d = draft(
        format!("Damaged {} received ({})", c.item, c.order_id),
        format!(
            "Hello,\n\nThe {} from order {} arrived damaged. The box was crushed and the product is broken. I have attached photos. Please arrange a replacement or refund of {}.\n\n{}",
            c.item, c.order_id, c.amount_text, c.customer.name
        ),
    );
    d.refund_status = "requested".to_string();
    d
}

fn t_wrong_item(c: &GenCtx) -> Draft {
    draft(
        format!("Wrong item delivered for {}", c.order_id),
        format!(
            "I received a completely different product from what I ordered. Order {} was supposed to contain a {}. Please fix this and send the correct item.\n\n{}",
            c.order_id, c.item, c.customer.name
        ),
    )
}

fn t_billing(c: &GenCtx) -> Draft {
    let mut d = draft(
        format!("Charged twice for order {}", c.order_id),
        format!(
            "I was charged twice for order {}. The amount {} appears two times on my card statement. Please reverse the duplicate charge immediately.\n\n{}",
            c.order_id, c.amount_text, c.customer.name
        ),
    );
    d.payment_status = "duplicate".to_string();
    d.method = Some("Credit Card".to_string());
    d
}

fn t_refund_not_received(c: &GenCtx) -> Draft {
    let mut d = draft(
        format!("Refund not received for {}", c.order_id),
        format!(
            "I returned the {} from order {} ten days ago. The refund of {} has still not been credited to my account. Please confirm when I will receive it.\n\n{}",
            c.item, c.order_id, c.amount_text, c.customer.name
        ),
    );
    d.refund_status = "pending".to_string();
    d
}

fn t_account_access(c: &GenCtx) -> Draft {
    let mut d = draft(
        "Can't log into my account".to_string(),
        format!(
            "I have been trying to log into my account for the last hour but I keep getting an error. Password reset emails are not arriving either. Please help me access my account.\n\n{}",
            c.customer.name
        ),
    );
    d.payment_status = "n/a".to_string();
    d
}

fn t_service(c: &GenCtx) -> Draft {
    let mut d = draft(
        "Very poor experience at your store".to_string(),
        format!(
            "I visited your store yesterday and the staff was extremely rude. Nobody helped me for 30 minutes and the manager dismissed my concern. This is unacceptable.\n\n{}",
            c.customer.name
        ),
    );
    d.payment_status = "n/a".to_string();
    d
}

fn t_quality(c: &GenCtx) -> Draft {
    let mut d = draft(
        format!("Quality issue with {}", c.item),
        format!(
            "The {} I ordered ({}) stopped working within a week. The build quality is disappointing. I want a replacement under warranty.\n\n{}",
            c.item, c.order_id, c.customer.name
        ),
    );
    d.refund_status = "requested".to_string();
    d
}

fn t_cancellation(c: &GenCtx) -> Draft {
    let mut d = draft(
        format!("Please cancel order {}", c.order_id),
        format!(
            "I want to cancel order {} for the {}. I placed it by mistake and it has not shipped yet. Please cancel and refund {}.\n\n{}",
            c.order_id, c.item, c.amount_text, c.customer.name
        ),
    );
    d.refund_status = "requested".to_string();
    d
}

fn t_missing_item(c: &GenCtx) -> Draft {
    draft(
        format!("Missing item in order {}", c.order_id),
        format!(
            "My order {} arrived today but one item is missing. I paid {} for two products and only received one. Please send the missing item.\n\n{}",
            c.order_id, c.amount_text, c.customer.name
        ),
    )
}

fn t_payment_failed(c: &GenCtx) -> Draft {
    let mut d = draft(
        "Payment failed but amount debited".to_string(),
        format!(
            "My payment of {} for order {} failed at checkout, but the amount was debited from my card. Transaction ID {}. Please confirm the refund or complete the order.\n\n{}",
            c.amount_text, c.order_id, c.txn_id, c.customer.name
        ),
    );
    d.payment_status = "failed".to_string();
    d.refund_status = "pending".to_string();
    d.method = Some("Credit Card".to_string());
    d
}

fn t_payment_pending(c: &GenCtx) -> Draft {
    let mut d = draft(
        "UPI payment stuck in pending".to_string(),
        format!(
            "I paid {} via UPI for order {} and the payment is still pending after 2 hours. The order shows as unpaid. UPI reference {}.\n\n{}",
            c.amount_text, c.order_id, c.txn_id, c.customer.name
        ),
    );
    d.payment_status = "pending".to_string();
    d.method = Some("UPI".to_string());
    d
}

fn t_chargeback(c: &GenCtx) -> Draft {
    let mut d = draft(
        format!("Chargeback filed for transaction {}", c.txn_id),
        format!(
            "I have filed a chargeback with my bank for transaction {} ({}), because the product never arrived. Please treat this as urgent.\n\n{}",
            c.txn_id, c.amount_text, c.customer.name
        ),
    );
    d.payment_status = "chargeback".to_string();
    d.method = Some("Credit Card".to_string());
    d
}

fn t_duplicate_payment(c: &GenCtx) -> Draft {
    let mut d = draft(
        format!("Duplicate payment for order {}", c.order_id),
        format!(
            "Order {} shows two successful payments of {} on my account. Please reverse the duplicate payment. Transaction IDs {} and {}.\n\n{}",
            c.order_id, c.amount_text, c.txn_id, c.txn_id2, c.customer.name
        ),
    );
    d.payment_status = "duplicate".to_string();
    d.refund_status = "requested".to_string();
    d
}

fn t_refund_processed(c: &GenCtx) -> Draft {
    let mut d = draft(
        "Refund processed - reference needed".to_string(),
        format!(
            "My refund of {} for order {} shows as processed. Can you share the refund reference number and expected credit date? Payment method: {}.\n\n{}",
            c.amount_text, c.order_id, c.method, c.customer.name
        ),
    );
    d.refund_status = "processed".to_string();
    d
}

fn t_cod_twice(c: &GenCtx) -> Draft {
    let mut d = draft(
        "COD payment collected twice".to_string(),
        format!(
            "The delivery agent collected {} in cash for order {}, but the app also shows a COD payment due. I have the payment slip. Please update the payment status.\n\n{}",
            c.amount_text, c.order_id, c.customer.name
        ),
    );
    d.payment_status = "duplicate".to_string();
    d.method = Some("Cash on Delivery".to_string());
    d
}

fn t_invoice_request(c: &GenCtx) -> Draft {
    draft(
        format!("Please share GST invoice for order {}", c.order_id),
        format!(
            "Hello, could you please email me the GST invoice for order {} ({})? I need it for expense reimbursement. My GSTIN is {}.\n\n{}",
            c.order_id, c.amount_text, c.gstin, c.customer.name
        ),
    )
}

fn t_invoice_correction(c: &GenCtx) -> Draft {
    draft(
        format!("Wrong GSTIN on invoice for {}", c.order_id),
        format!(
            "The invoice for order {} has the wrong GSTIN. Please correct it and send an updated tax invoice. Amount: {}.\n\n{}",
            c.order_id, c.amount_text, c.customer.name
        ),
    )
}

fn t_payment_receipt(c: &GenCtx) -> Draft {
    draft(
        format!("Payment receipt required for {}", c.txn_id),
        format!(
            "I need a payment receipt for transaction {} of {}. The order is {}. Please send the receipt to this email.\n\n{}",
            c.txn_id, c.amount_text, c.order_id, c.customer.name
        ),
    )
}

fn t_refund_receipt(c: &GenCtx) -> Draft {
    let mut d = draft(
        format!("Refund receipt for order {}", c.order_id),
        format!(
            "Please share the refund receipt for {} against order {}. I need proof of the refund for my records.\n\n{}",
            c.amount_text, c.order_id, c.customer.name
        ),
    );
    d.refund_status = "processed".to_string();
    d
}

fn t_duplicate_receipt(c: &GenCtx) -> Draft {
    draft(
        format!("Duplicate receipt for order {}", c.order_id),
        format!(
            "I received two copies of the receipt for order {}. Please confirm which one is valid and send a corrected copy.\n\n{}",
            c.order_id, c.customer.name
        ),
    )
}

static COMPLAINT_TEMPLATES: &[fn(&GenCtx) -> Draft] = &[
    t_delivery_delay,
    t_damaged_item,
    t_wrong_item,
    t_billing,
    t_refund_not_received,
    t_account_access,
    t_service,
    t_quality,
    t_cancellation,
    t_missing_item,
];

static PAYMENT_TEMPLATES: &[fn(&GenCtx) -> Draft] = &[
    t_payment_failed,
    t_payment_pending,
    t_chargeback,
    t_duplicate_payment,
    t_refund_processed,
    t_cod_twice,
];

static RECEIPT_TEMPLATES: &[fn(&GenCtx) -> Draft] = &[
    t_invoice_request,
    t_invoice_correction,
    t_payment_receipt,
    t_refund_receipt,
    t_duplicate_receipt,
];

fn pick_template(rng: &mut ThreadRng) -> fn(&GenCtx) -> Draft {
    let r: f64 = rng.gen_range(0.0..1.0);
    let bag = if r < 0.40 {
        COMPLAINT_TEMPLATES
    } else if r < 0.75 {
        PAYMENT_TEMPLATES
    } else {
        RECEIPT_TEMPLATES
    };
    bag[rng.gen_range(0..bag.len())]
}

pub fn generate_email() -> IncomingEmail {
    let mut rng = rand::thread_rng();
    let ctx = build_context(&mut rng);
    let template = pick_template(&mut rng);
    let Draft {
        subject,
        body,
        payment_status,
        refund_status,
        method,
    } = template(&ctx);

    let now = Utc::now();
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed) + 1;

    IncomingEmail {
        id: format!("em_{}_{}", now.timestamp_millis(), seq),
        channel: "email".to_string(),
        from: Sender {
            name: ctx.customer.name.clone(),
            email: ctx.customer.email.clone(),
        },
        subject,
        body,
        received_at: now.to_rfc3339(),
        context: EmailContext {
            customer: ctx.customer,
            amount: ctx.amount,
            amount_text: ctx.amount_text,
            order_id: ctx.order_id,
            txn_id: ctx.txn_id,
            item: ctx.item,
            method: method.unwrap_or(ctx.method),
            gstin: ctx.gstin,
            payment_status,
            refund_status,
        },
    }
}
