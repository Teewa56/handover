//! Handover: staged business buyouts.
//!
//! Each buyer payment goes straight to the seller and releases share units in
//! the same transaction. The contract never holds money.
//!
//! Share units are records in this contract, not legal shares.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

const DAY: u32 = 17_280; // ledgers, at about 5 seconds each
const TTL_THRESHOLD: u32 = 60 * DAY;
const TTL_EXTEND_TO: u32 = 120 * DAY;

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Status {
    Created,
    Active,
    Completed,
    Defaulted,
    Cancelled,
}

/// Fixed at creation. Amounts are in the token's smallest unit, times in seconds.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Terms {
    pub seller: Address,
    pub buyer: Address,
    pub token: Address,
    pub total_units: i128,
    pub price: i128,
    pub down_payment: i128,
    pub installment: i128,
    pub interval: u64,
    pub grace: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Deal {
    pub terms: Terms,
    pub status: Status,
    pub paid: i128,
    pub units_released: i128,
    pub start: u64,
    /// Zero unless the deal is active.
    pub next_due: u64,
}

#[contracttype]
pub enum Key {
    NextId,
    Deal(u64),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    DealNotFound = 1,
    InvalidTerms = 2,
    WrongStatus = 3,
    InvalidAmount = 4,
    NotOverdue = 5,
}

#[contractevent]
pub struct DealCreated {
    #[topic]
    pub id: u64,
    pub terms: Terms,
}

/// Emitted for the down payment and every later payment.
#[contractevent]
pub struct Paid {
    #[topic]
    pub id: u64,
    pub amount: i128,
    pub paid: i128,
    pub units_released: i128,
}

#[contractevent]
pub struct Closed {
    #[topic]
    pub id: u64,
    pub status: Status,
    pub units_released: i128,
}

#[contract]
pub struct Handover;

#[contractimpl]
impl Handover {
    /// Seller proposes a deal. Returns its id.
    pub fn create_deal(env: Env, terms: Terms) -> Result<u64, Error> {
        terms.seller.require_auth();
        let t = &terms;
        if t.seller == t.buyer
            || t.total_units <= 0
            || t.price <= 0
            || t.down_payment < 0
            || t.down_payment >= t.price
            || t.installment <= 0
            || t.installment > t.price - t.down_payment
            || t.interval == 0
            // Guarantees the release calculation can never overflow later.
            || t.price.checked_mul(t.total_units).is_none()
        {
            return Err(Error::InvalidTerms);
        }

        let id: u64 = env.storage().instance().get(&Key::NextId).unwrap_or(1);
        env.storage().instance().set(&Key::NextId, &(id + 1));
        let deal = Deal {
            terms: terms.clone(),
            status: Status::Created,
            paid: 0,
            units_released: 0,
            start: 0,
            next_due: 0,
        };
        save(&env, id, &deal);
        DealCreated { id, terms }.publish(&env);
        Ok(id)
    }

    /// Buyer accepts the terms and pays the down payment.
    pub fn accept(env: Env, id: u64) -> Result<(), Error> {
        let mut deal = load(&env, id)?;
        deal.terms.buyer.require_auth();
        require_status(&deal, Status::Created)?;

        deal.status = Status::Active;
        deal.start = env.ledger().timestamp();
        let down = deal.terms.down_payment;
        apply_payment(&env, id, deal, down);
        Ok(())
    }

    /// Buyer pays any amount up to the balance. Paying ahead moves the due date.
    /// A late payment is accepted until the seller declares default.
    pub fn pay(env: Env, id: u64, amount: i128) -> Result<(), Error> {
        let deal = load(&env, id)?;
        deal.terms.buyer.require_auth();
        require_status(&deal, Status::Active)?;
        if amount <= 0 || amount > deal.terms.price - deal.paid {
            return Err(Error::InvalidAmount);
        }
        apply_payment(&env, id, deal, amount);
        Ok(())
    }

    /// Seller ends an overdue deal. Units already paid for stay with the buyer.
    pub fn declare_default(env: Env, id: u64) -> Result<(), Error> {
        let deal = load(&env, id)?;
        deal.terms.seller.require_auth();
        require_status(&deal, Status::Active)?;
        if env.ledger().timestamp() <= deal.next_due.saturating_add(deal.terms.grace) {
            return Err(Error::NotOverdue);
        }
        close(&env, id, deal, Status::Defaulted);
        Ok(())
    }

    /// Seller withdraws a deal the buyer has not accepted.
    pub fn cancel(env: Env, id: u64) -> Result<(), Error> {
        let deal = load(&env, id)?;
        deal.terms.seller.require_auth();
        require_status(&deal, Status::Created)?;
        close(&env, id, deal, Status::Cancelled);
        Ok(())
    }

    pub fn get_deal(env: Env, id: u64) -> Result<Deal, Error> {
        load(&env, id)
    }
}

fn load(env: &Env, id: u64) -> Result<Deal, Error> {
    env.storage()
        .persistent()
        .get(&Key::Deal(id))
        .ok_or(Error::DealNotFound)
}

fn save(env: &Env, id: u64, deal: &Deal) {
    let key = Key::Deal(id);
    env.storage().persistent().set(&key, deal);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn require_status(deal: &Deal, expected: Status) -> Result<(), Error> {
    if deal.status == expected {
        Ok(())
    } else {
        Err(Error::WrongStatus)
    }
}

fn apply_payment(env: &Env, id: u64, mut deal: Deal, amount: i128) {
    let t = &deal.terms;
    deal.paid += amount;
    // Computed from the running total, so rounding never accumulates and full
    // payment releases exactly total_units.
    deal.units_released = t.total_units * deal.paid / t.price;

    if deal.paid == t.price {
        deal.status = Status::Completed;
        deal.next_due = 0;
    } else {
        let covered = (deal.paid - t.down_payment) / t.installment;
        let periods = u64::try_from(covered)
            .unwrap_or(u64::MAX)
            .saturating_add(1);
        deal.next_due = deal.start.saturating_add(periods.saturating_mul(t.interval));
    }

    save(env, id, &deal);
    Paid {
        id,
        amount,
        paid: deal.paid,
        units_released: deal.units_released,
    }
    .publish(env);

    // A failed transfer reverts the whole call, including the release above.
    if amount > 0 {
        token::TokenClient::new(env, &deal.terms.token).transfer(
            &deal.terms.buyer,
            &deal.terms.seller,
            &amount,
        );
    }
    if deal.status == Status::Completed {
        Closed {
            id,
            status: Status::Completed,
            units_released: deal.units_released,
        }
        .publish(env);
    }
}

fn close(env: &Env, id: u64, mut deal: Deal, status: Status) {
    deal.status = status;
    deal.next_due = 0;
    save(env, id, &deal);
    Closed {
        id,
        status,
        units_released: deal.units_released,
    }
    .publish(env);
}

#[cfg(test)]
mod test;
