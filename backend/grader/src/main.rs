//! Trusted grader. Loads a compiled program and runs a level's checks against it.
//!
//! Usage: grader <level> <path/to/program.so>
//! Prints one JSON object on stdout. `detail` says why a check failed and is
//! shown to the player.

use std::panic::{self, AssertUnwindSafe};
use std::path::Path;
use std::process::ExitCode;
use std::time::Instant;

use serde::Serialize;

mod support;

#[derive(Serialize)]
pub struct Withdrawal {
    amount: u64,
    accepted: bool,
    // Signed account changes in vault, treasury, recipient order.
    expected: [i64; 3],
    actual: [i64; 3],
}

pub struct Check {
    pub name: &'static str,
    pub run: fn(&Path, &mut Vec<Withdrawal>) -> Result<(), String>,
}

#[derive(Serialize)]
struct CheckResult {
    name: &'static str,
    passed: bool,
    detail: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    withdrawals: Vec<Withdrawal>,
    millis: u128,
}

#[derive(Serialize)]
struct Report {
    level: String,
    passed: bool,
    checks: Vec<CheckResult>,
}

// One module per folder in `levels/`, plus `checks_for`, written by build.rs.
include!(concat!(env!("OUT_DIR"), "/levels.rs"));

fn run_check(check: &Check, program: &Path) -> CheckResult {
    let started = Instant::now();
    let mut withdrawals = Vec::new();
    let outcome = panic::catch_unwind(AssertUnwindSafe(|| (check.run)(program, &mut withdrawals)))
        .unwrap_or_else(|_| Err("check panicked".to_string()));
    CheckResult {
        name: check.name,
        passed: outcome.is_ok(),
        detail: outcome.err(),
        withdrawals,
        millis: started.elapsed().as_millis(),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [level, program] = args.as_slice() else {
        eprintln!("usage: grader <level> <program.so>");
        return ExitCode::from(2);
    };
    let Some(checks) = checks_for(level) else {
        eprintln!("unknown level: {level}");
        return ExitCode::from(2);
    };

    let results: Vec<CheckResult> = checks
        .iter()
        .map(|check| run_check(check, Path::new(program)))
        .collect();
    let report = Report {
        level: level.clone(),
        passed: results.iter().all(|r| r.passed),
        checks: results,
    };
    println!("{}", serde_json::to_string(&report).expect("report serializes"));
    ExitCode::SUCCESS
}
