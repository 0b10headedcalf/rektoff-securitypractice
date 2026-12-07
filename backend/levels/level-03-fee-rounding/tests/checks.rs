//! Checks for Level 3. Players see each check's name and, on a failure, why.
//!
//! Every check builds a fresh VM, so checks cannot affect each other.

use std::path::Path;

use litesvm::LiteSVM;
use solana_address::Address;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_signer::Signer;

use crate::Check;
use crate::support::{SOL, account_data, balance, funded_user, ix_data, load, seed_account, send};

pub const CHECKS: &[Check] = &[
    Check {
        name: "small withdrawals cannot skip the fee",
        run: small_withdrawals_pay,
    },
    Check {
        name: "a normal withdrawal pays exactly 1%",
        run: normal_withdrawal_pays_one_percent,
    },
    Check {
        name: "only the owner can withdraw",
        run: stranger_cannot_withdraw,
    },
];

const PROGRAM_ID: &str = "HhEeHuUkuos2hGCbsxfGMYPmWKZQ1KCHdJHS5DvzcH4B";

struct World {
    svm: LiteSVM,
    program: Address,
    owner: Keypair,
    vault: Address,
    treasury: Address,
    /// Already funded, so it can receive amounts far below the rent minimum.
    destination: Address,
}

fn withdraw_ix(world: &World, signer: Address, amount: u64) -> Instruction {
    Instruction {
        program_id: world.program,
        accounts: vec![
            AccountMeta::new(world.vault, false),
            AccountMeta::new_readonly(signer, true),
            AccountMeta::new(world.treasury, false),
            AccountMeta::new(world.destination, false),
        ],
        data: ix_data("withdraw", &amount.to_le_bytes()),
    }
}

fn funded_vault(so: &Path, amount: u64) -> Result<World, String> {
    let (mut svm, program) = load(so, PROGRAM_ID)?;
    let owner = funded_user(&mut svm)?;
    let treasury = funded_user(&mut svm)?.pubkey();
    let destination = funded_user(&mut svm)?.pubkey();
    let data = account_data("Vault", &[owner.pubkey().as_ref(), treasury.as_ref()]);
    let vault = seed_account(&mut svm, program, data, amount)?;
    Ok(World {
        svm,
        program,
        owner,
        vault,
        treasury,
        destination,
    })
}

fn balances(world: &World) -> [i64; 3] {
    [world.vault, world.treasury, world.destination]
        .map(|account| balance(&world.svm, &account) as i64)
}

fn withdrawal(
    world: &mut World,
    signer: &Keypair,
    amount: u64,
    rows: &mut Vec<crate::Withdrawal>,
) -> bool {
    let before = balances(world);
    let ix = withdraw_ix(world, signer.pubkey(), amount);
    let accepted = send(&mut world.svm, ix, signer).is_ok();
    let after = balances(world);
    let actual = std::array::from_fn(|i| after[i] - before[i]);
    let fee = amount.div_ceil(100) as i64;
    let expected = if accepted && signer.pubkey() == world.owner.pubkey() {
        [-(amount as i64), fee, amount as i64 - fee]
    } else {
        [0; 3]
    };
    rows.push(crate::Withdrawal {
        amount,
        accepted,
        expected,
        actual,
    });
    accepted
}

fn verify(rows: &[crate::Withdrawal]) -> Result<(), String> {
    if rows.iter().all(|row| row.expected == row.actual) {
        Ok(())
    } else {
        Err("Account changes differ from the expected withdrawal amounts.".into())
    }
}

fn small_withdrawals_pay(so: &Path, rows: &mut Vec<crate::Withdrawal>) -> Result<(), String> {
    let mut world = funded_vault(so, SOL)?;
    let owner = world.owner.insecure_clone();
    for amount in [99, 150, 10_001] {
        withdrawal(&mut world, &owner, amount, rows);
    }
    verify(rows)
}

fn normal_withdrawal_pays_one_percent(
    so: &Path,
    rows: &mut Vec<crate::Withdrawal>,
) -> Result<(), String> {
    let mut world = funded_vault(so, 2 * SOL)?;
    let owner = world.owner.insecure_clone();
    if !withdrawal(&mut world, &owner, SOL, rows) {
        return Err("A normal withdrawal must succeed.".into());
    }
    verify(rows)
}

fn stranger_cannot_withdraw(so: &Path, rows: &mut Vec<crate::Withdrawal>) -> Result<(), String> {
    let mut world = funded_vault(so, SOL)?;
    let stranger = funded_user(&mut world.svm)?;
    withdrawal(&mut world, &stranger, SOL / 2, rows);
    verify(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn correct_fee_with_wrong_recipient_credit_fails() {
        let mut row = crate::Withdrawal {
            amount: 150,
            accepted: true,
            expected: [-150, 2, 148],
            actual: [-150, 2, 147],
        };
        assert!(verify(std::slice::from_ref(&row)).is_err());
        row.actual = [-150, 2, 148];
        assert!(verify(&[row]).is_ok());
    }
}
