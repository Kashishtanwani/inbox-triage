mod classifier;
mod data;
mod model;

use axum::{
    Json, Router,
    extract::State,
    response::sse::{Event, KeepAlive, Sse},
    routing::{get, post},
};
use chrono::{Duration as ChronoDuration, Utc};
use futures_core::Stream;
use model::{
    ClassifiedEmail, ControlRequest, NewEmailPayload, Simulation, Snapshot, Stats,
};
use serde::Serialize;
use std::{convert::Infallible, sync::Arc, time::Duration};
use tokio::{
    net::TcpListener,
    sync::{Mutex, broadcast},
    time::sleep,
};
use tokio_stream::{StreamExt, wrappers::BroadcastStream};
use tower_http::services::ServeDir;

#[derive(Clone, Debug)]
struct OutEvent {
    event: String,
    data: String,
}

struct AppState {
    emails: Vec<ClassifiedEmail>,
    stats: Stats,
    simulation: Simulation,
}

impl AppState {
    fn new() -> Self {
        Self {
            emails: Vec::new(),
            stats: Stats::default(),
            simulation: Simulation {
                running: true,
                speed: 1.0,
            },
        }
    }
}

type SharedState = Arc<Mutex<AppState>>;

#[derive(Clone)]
struct Ctx {
    state: SharedState,
    tx: broadcast::Sender<OutEvent>,
}

fn compute_stats(emails: &[ClassifiedEmail]) -> Stats {
    let mut stats = Stats::default();
    let mut confidence_sum = 0.0;

    for email in emails {
        stats.total += 1;
        match email.email_type.as_str() {
            "complaints" => stats.by_type.complaints += 1,
            "payments" => stats.by_type.payments += 1,
            "receipts" => stats.by_type.receipts += 1,
            _ => {}
        }
        if email.severity == "high" {
            stats.high_severity += 1;
        }
        if email.refund_status != "none" && email.refund_status != "n/a" {
            stats.refunds += 1;
        }
        if email.review {
            stats.needs_review += 1;
        }
        confidence_sum += email.confidence;
    }

    stats.complaints = stats.by_type.complaints;
    stats.payments = stats.by_type.payments;
    stats.receipts = stats.by_type.receipts;
    if stats.total > 0 {
        stats.avg_confidence = ((confidence_sum / stats.total as f64) * 100.0).round() as u32;
    }
    stats
}

fn send_event(tx: &broadcast::Sender<OutEvent>, event: &str, payload: impl Serialize) {
    if let Ok(data) = serde_json::to_string(&payload) {
        let _ = tx.send(OutEvent {
            event: event.to_string(),
            data,
        });
    }
}

async fn snapshot(state: &SharedState) -> Snapshot {
    let s = state.lock().await;
    Snapshot {
        emails: s.emails.clone(),
        stats: s.stats.clone(),
        simulation: s.simulation.clone(),
    }
}

async fn ingest(state: &SharedState, tx: &broadcast::Sender<OutEvent>, raw: model::IncomingEmail) {
    let classified = classifier::classify(raw);
    let payload = {
        let mut s = state.lock().await;
        s.emails.insert(0, classified.clone());
        if s.emails.len() > 300 {
            s.emails.truncate(300);
        }
        s.stats = compute_stats(&s.emails);
        NewEmailPayload {
            email: classified,
            stats: s.stats.clone(),
        }
    };
    send_event(tx, "email:new", payload);
}

async fn seed(state: &SharedState, count: usize) {
    let now = Utc::now();
    let mut list = Vec::with_capacity(count);

    for i in 0..count {
        let mut raw = data::generate_email();
        let offset = ((count - i) as i64) * 90 + (rand::random::<u64>() % 60) as i64;
        raw.received_at = (now - ChronoDuration::seconds(offset)).to_rfc3339();
        list.push(classifier::classify(raw));
    }

    list.sort_by(|a, b| b.received_at.cmp(&a.received_at));

    let mut s = state.lock().await;
    s.emails = list;
    s.stats = compute_stats(&s.emails);
}

async fn get_state(State(ctx): State<Ctx>) -> Json<Snapshot> {
    Json(snapshot(&ctx.state).await)
}

async fn sse_handler(
    State(ctx): State<Ctx>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = ctx.tx.subscribe();
    let stream = BroadcastStream::new(rx).map(|item| match item {
        Ok(ev) => Ok(Event::default().event(ev.event).data(ev.data)),
        Err(_) => Ok(Event::default().comment("stream-lagged")),
    });

    Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(12))
            .text("keep-alive"),
    )
}

async fn control(
    State(ctx): State<Ctx>,
    Json(req): Json<ControlRequest>,
) -> Json<Simulation> {
    match req.action.as_str() {
        "reset" => {
            seed(&ctx.state, 12).await;
            let snap = snapshot(&ctx.state).await;
            send_event(&ctx.tx, "reset", snap);
        }
        "burst" => {
            let state = ctx.state.clone();
            let tx = ctx.tx.clone();
            tokio::spawn(async move {
                for i in 0..5 {
                    if i > 0 {
                        sleep(Duration::from_millis(220)).await;
                    }
                    ingest(&state, &tx, data::generate_email()).await;
                }
            });
        }
        "pause" | "resume" | "speed" => {
            let mut s = ctx.state.lock().await;
            match req.action.as_str() {
                "pause" => s.simulation.running = false,
                "resume" => s.simulation.running = true,
                "speed" => {
                    if let Some(speed) = req.speed {
                        s.simulation.speed = speed.clamp(0.5, 8.0);
                    }
                }
                _ => {}
            }
        }
        _ => {}
    }

    let sim = {
        let s = ctx.state.lock().await;
        s.simulation.clone()
    };
    send_event(&ctx.tx, "simulation", sim.clone());
    Json(sim)
}

async fn run_simulator(state: SharedState, tx: broadcast::Sender<OutEvent>) {
    loop {
        let (running, speed) = {
            let s = state.lock().await;
            (s.simulation.running, s.simulation.speed)
        };

        if !running {
            sleep(Duration::from_millis(300)).await;
            continue;
        }

        let jitter = 0.75 + rand::random::<f64>() * 0.5;
        let wait_ms = ((2600.0 / speed.max(0.1)) * jitter).max(450.0) as u64;
        sleep(Duration::from_millis(wait_ms)).await;

        let still_running = {
            let s = state.lock().await;
            s.simulation.running
        };
        if still_running {
            ingest(&state, &tx, data::generate_email()).await;
        }
    }
}

#[tokio::main]
async fn main() {
    let state: SharedState = Arc::new(Mutex::new(AppState::new()));
    seed(&state, 12).await;

    let (tx, _rx) = broadcast::channel::<OutEvent>(1024);
    tokio::spawn(run_simulator(state.clone(), tx.clone()));

    let ctx = Ctx {
        state: state.clone(),
        tx: tx.clone(),
    };

    let public_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("public");

    let app = Router::new()
        .route("/api/state", get(get_state))
        .route("/api/events", get(sse_handler))
        .route("/api/control", post(control))
        .fallback_service(ServeDir::new(public_dir))
        .with_state(ctx);

    let port = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
        .unwrap_or(4000);

    let listener = TcpListener::bind(("127.0.0.1", port)).await.unwrap();
    println!("Inbox Triage running at http://localhost:{}", port);
    axum::serve(listener, app).await.unwrap();
}
