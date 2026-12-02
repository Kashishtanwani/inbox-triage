use crate::model::{ClassifiedEmail, IncomingEmail};
use regex::Regex;
use std::sync::LazyLock;

static COMPLAINT_PATTERNS: LazyLock<Vec<(Regex, i32)>> = LazyLock::new(|| {
    vec![
        (
            Regex::new(r"(?i)\b(complaint|complain|unacceptable|frustrat\w*|angry|disappoint\w*|escalat\w*|urgent|poor|rude|terrible|worst)\b").unwrap(),
            3,
        ),
        (
            Regex::new(r"(?i)\b(not received|haven'?t received|hasn'?t arrived|didn'?t arrive|not arrived|delay(?:ed)?|late|missing|damaged|broken|defective|cracked|wrong (?:item|product|size)|never (?:arrived|received)|no refund|refund not|refund still|not been refunded|double charge|charged twice|overcharg\w*|can'?t log ?in(?:to)?|unable to log ?in|unable to access|cancel\w*|return request|quality issue|stopped working)\b").unwrap(),
            3,
        ),
        (
            Regex::new(r"(?i)\b(issue|problem|wrong|error|return|replace|complaint)\b").unwrap(),
            1,
        ),
    ]
});

static PAYMENT_PATTERNS: LazyLock<Vec<(Regex, i32)>> = LazyLock::new(|| {
    vec![
        (
            Regex::new(r"(?i)\b(payment|transaction|txn|gateway|upi|card|net ?banking|wallet|cod|cash on delivery|settlement|chargeback|debited|credited|charge)\b").unwrap(),
            2,
        ),
        (
            Regex::new(r"(?i)\b(payment failed|failed payment|amount debited|debited twice|pending payment|payment stuck|payment successful|paid but|refund processed|refund reference|double charge|duplicate payment|collected twice|duplicate|transaction id|txn id|chargeback|dispute|fraud)\b").unwrap(),
            3,
        ),
        (
            Regex::new(r"(?i)\b(chargeback|dispute|fraud)\b").unwrap(),
            3,
        ),
    ]
});

static RECEIPT_PATTERNS: LazyLock<Vec<(Regex, i32)>> = LazyLock::new(|| {
    vec![
        (
            Regex::new(r"(?i)\b(invoice|receipt|gst|gstin|tax invoice|bill|billing document|purchase proof|e-?invoice)\b").unwrap(),
            3,
        ),
        (
            Regex::new(r"(?i)\b(share|send|issue|download|duplicate|copy|correct|update)\b[^.]{0,40}\b(invoice|receipt|bill)\b").unwrap(),
            2,
        ),
    ]
});

static HIGH_PATTERN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(urgent|immediately|escalat\w*|angry|fraud|chargeback|legal|consumer court)\b").unwrap()
});

static NEGATIVE_PATTERN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(angry|frustrat\w*|disappoint\w*|poor|unacceptable|rude|worst|terrible|broken|damaged|failed|stuck|duplicate|not received|missing)\b").unwrap()
});

static POSITIVE_PATTERN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(thanks?|thank you|happy|great|appreciate|love)\b").unwrap()
});

fn score(patterns: &[(Regex, i32)], text: &str) -> i32 {
    patterns
        .iter()
        .filter(|(re, _)| re.is_match(text))
        .map(|(_, weight)| *weight)
        .sum()
}

fn aov_bucket(amount: u64) -> (&'static str, &'static str, u32) {
    if amount < 500 {
        ("aov-1", "Under ₹500", 1)
    } else if amount < 2000 {
        ("aov-2", "₹500–2,000", 2)
    } else if amount < 5000 {
        ("aov-3", "₹2,000–5,000", 3)
    } else if amount < 10000 {
        ("aov-4", "₹5,000–10,000", 4)
    } else {
        ("aov-5", "₹10,000+", 5)
    }
}

fn ltv_segment(ltv: u64) -> (&'static str, &'static str) {
    if ltv < 5000 {
        ("new", "New")
    } else if ltv < 25000 {
        ("repeat", "Repeat")
    } else if ltv < 75000 {
        ("loyal", "Loyal")
    } else {
        ("vip", "VIP")
    }
}

fn refund_label(status: &str) -> &'static str {
    match status {
        "pending" => "Refund pending",
        "processed" => "Refund processed",
        "requested" => "Refund requested",
        "full" => "Full refund",
        "partial" => "Partial refund",
        _ => "No refund",
    }
}

fn complaint_category(text: &str) -> (&'static str, &'static str, u32) {
    if text.contains("cancel") {
        ("cancellation", "Cancellation", 9)
    } else if text.contains("damaged") || text.contains("broken") || text.contains("cracked") {
        ("damaged", "Damaged item", 4)
    } else if text.contains("wrong item")
        || text.contains("wrong product")
        || text.contains("different product")
    {
        ("wrong_item", "Wrong item", 5)
    } else if text.contains("charged twice")
        || text.contains("double charge")
        || text.contains("duplicate charge")
        || text.contains("overcharg")
        || text.contains("billing")
        || text.contains("card statement")
    {
        ("billing", "Billing & charges", 3)
    } else if text.contains("refund") || text.contains("returned") {
        ("refund", "Refunds & returns", 2)
    } else if text.contains("delivery")
        || text.contains("arriv")
        || text.contains("ship")
        || text.contains("track")
        || text.contains("parcel")
        || text.contains("courier")
        || text.contains("missing")
    {
        ("delivery", "Delivery & shipping", 1)
    } else if text.contains("quality")
        || text.contains("stopped working")
        || text.contains("not working")
        || text.contains("warranty")
    {
        ("quality", "Product quality", 6)
    } else if text.contains("log in")
        || text.contains("login")
        || text.contains("password")
        || text.contains("otp")
        || text.contains("access my account")
    {
        ("account", "Account access", 7)
    } else if text.contains("staff")
        || text.contains("rude")
        || text.contains("store")
        || text.contains("manager")
        || text.contains("support")
    {
        ("service", "Staff & service", 8)
    } else {
        ("other", "Other query", 10)
    }
}

fn payment_category(text: &str) -> (&'static str, &'static str) {
    if text.contains("twice")
        || text.contains("duplicate")
        || text.contains("double charge")
    {
        ("double_charge", "Duplicate charge")
    } else if text.contains("chargeback") || text.contains("dispute") {
        ("chargeback", "Chargeback")
    } else if text.contains("failed") || text.contains("declined") {
        ("failed", "Payment failed")
    } else if text.contains("pending")
        || text.contains("stuck")
        || text.contains("not reflected")
        || text.contains("unpaid")
    {
        ("pending", "Payment pending")
    } else if text.contains("refund") {
        ("refund", "Refund status")
    } else if text.contains("confirm")
        || text.contains("successful")
        || text.contains("success")
        || text.contains("verify")
    {
        ("confirmation", "Payment confirmation")
    } else {
        ("other", "Other payment")
    }
}

fn receipt_category(text: &str) -> (&'static str, &'static str) {
    let correction = (text.contains("wrong")
        || text.contains("correct")
        || text.contains("update"))
        && (text.contains("gst") || text.contains("gstin") || text.contains("invoice"));

    if correction {
        ("invoice_correction", "Invoice correction")
    } else if text.contains("duplicate") {
        ("duplicate", "Duplicate receipt")
    } else if text.contains("refund") {
        ("refund_receipt", "Refund receipt")
    } else if text.contains("invoice") || text.contains("bill") {
        ("invoice_request", "GST invoice")
    } else if text.contains("receipt") || text.contains("payment proof") {
        ("payment_receipt", "Payment receipt")
    } else {
        ("other", "Other receipt")
    }
}

fn summarize(body: &str) -> String {
    let one = body.split_whitespace().collect::<Vec<_>>().join(" ");
    let cleaned = one
        .trim_start_matches("Hi team, ")
        .trim_start_matches("Hello, ")
        .trim_start_matches("Hi, ");
    let mut out = cleaned.to_string();
    if out.chars().count() > 168 {
        out = out.chars().take(165).collect::<String>();
        out.push('…');
    }
    out
}

fn push_tag(tags: &mut Vec<String>, tag: &str) {
    if !tags.iter().any(|t| t == tag) {
        tags.push(tag.to_string());
    }
}

pub fn classify(incoming: IncomingEmail) -> ClassifiedEmail {
    let text = format!("{} {}", incoming.subject, incoming.body).to_lowercase();
    let complaint_score = score(&COMPLAINT_PATTERNS, &text);
    let payment_score = score(&PAYMENT_PATTERNS, &text);
    let receipt_score = score(&RECEIPT_PATTERNS, &text);

    let (email_type, type_label, top, second) =
        if receipt_score >= 3 && receipt_score >= payment_score && receipt_score >= complaint_score {
            let mut scores = [complaint_score, payment_score];
            scores.sort_unstable();
            ("receipts", "Receipts", receipt_score, scores[1])
        } else if complaint_score >= payment_score {
            let mut scores = [payment_score, receipt_score];
            scores.sort_unstable();
            ("complaints", "Complaints", complaint_score, scores[1])
        } else if payment_score > 0 {
            let mut scores = [complaint_score, receipt_score];
            scores.sort_unstable();
            ("payments", "Payments", payment_score, scores[1])
        } else {
            ("complaints", "Complaints", 1, 0)
        };

    let (category, category_label, cat_order) = match email_type {
        "complaints" => {
            let (key, label, order) = complaint_category(&text);
            (key.to_string(), label.to_string(), order)
        }
        "payments" => {
            let (key, label) = payment_category(&text);
            (key.to_string(), label.to_string(), 0)
        }
        _ => {
            let (key, label) = receipt_category(&text);
            (key.to_string(), label.to_string(), 0)
        }
    };

    let (aov_key, aov_label, aov_order) = aov_bucket(incoming.context.amount);
    let (ltv_key, ltv_label) = ltv_segment(incoming.context.customer.ltv);

    let (group_key, group_label, group_order) = if email_type == "complaints" {
        (category.clone(), category_label.clone(), cat_order)
    } else {
        (aov_key.to_string(), aov_label.to_string(), aov_order)
    };

    let refund_status = incoming.context.refund_status.clone();
    let refund_text = refund_label(&refund_status).to_string();
    let payment_status = incoming.context.payment_status.clone();
    let payment_method = incoming.context.method.clone();
    let summary = summarize(&incoming.body);

    let high = HIGH_PATTERN.is_match(&text)
        || (email_type == "payments" && matches!(category.as_str(), "chargeback" | "double_charge"));
    let severity = if high {
        "high"
    } else if email_type == "complaints"
        || (email_type == "payments" && category != "confirmation")
        || matches!(refund_status.as_str(), "pending" | "requested")
    {
        "medium"
    } else {
        "low"
    };

    let sentiment = if email_type == "complaints" || NEGATIVE_PATTERN.is_match(&text) {
        "negative"
    } else if POSITIVE_PATTERN.is_match(&text) {
        "positive"
    } else {
        "neutral"
    };

    let margin = (top - second).max(0) as f64;
    let jitter = ((incoming.id.bytes().map(|b| b as u32).sum::<u32>() % 100) as f64 / 100.0)
        * 0.04
        - 0.02;
    let confidence = (0.72 + (top.min(20) as f64) * 0.015 + margin.min(20.0) * 0.01 + jitter)
        .clamp(0.61, 0.99);
    let confidence_pct = (confidence * 100.0).round() as u32;
    let review = confidence < 0.78;

    let severity_label = match severity {
        "high" => "High",
        "medium" => "Medium",
        _ => "Low",
    };

    let mut tags = Vec::new();
    push_tag(&mut tags, severity_label);
    if email_type != "complaints" {
        push_tag(&mut tags, &category_label);
    } else {
        push_tag(&mut tags, aov_label);
    }
    push_tag(&mut tags, ltv_label);
    if refund_status != "none" && refund_status != "n/a" {
        push_tag(&mut tags, &refund_text);
    }
    if email_type == "payments" {
        push_tag(&mut tags, &incoming.context.method);
    }

    ClassifiedEmail {
        id: incoming.id,
        channel: incoming.channel,
        from: incoming.from,
        subject: incoming.subject,
        body: incoming.body,
        received_at: incoming.received_at,
        context: incoming.context,
        email_type: email_type.to_string(),
        type_label: type_label.to_string(),
        category,
        category_label,
        group_key,
        group_label,
        group_order,
        aov_bucket: aov_key.to_string(),
        aov_label: aov_label.to_string(),
        ltv_segment: ltv_key.to_string(),
        ltv_label: ltv_label.to_string(),
        refund_status,
        refund_label: refund_text,
        payment_status,
        payment_method,
        severity: severity.to_string(),
        sentiment: sentiment.to_string(),
        confidence,
        confidence_pct,
        review,
        tags,
        summary,
    }
}
