extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
};

const U: i128 = 10_000_000; // one token, 7 decimals
const INTERVAL: u64 = 300;
const GRACE: u64 = 60;
const START: u64 = 1_000;

struct Setup<'a> {
    env: Env,
    app: HandoverClient<'a>,
    token: TokenClient<'a>,
    terms: Terms,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);

    let seller = Address::generate(&env);
    let buyer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
    StellarAssetClient::new(&env, &asset.address()).mint(&buyer, &(20_000 * U));

    let app = HandoverClient::new(&env, &env.register(Handover, ()));
    let token = TokenClient::new(&env, &asset.address());
    let terms = Terms {
        seller,
        buyer,
        token: asset.address(),
        total_units: 6_000,
        price: 12_000 * U,
        down_payment: 2_000 * U,
        installment: 1_000 * U,
        interval: INTERVAL,
        grace: GRACE,
    };
    Setup { env, app, token, terms }
}

fn active<'a>() -> (Setup<'a>, u64) {
    let s = setup();
    let id = s.app.create_deal(&s.terms);
    s.app.accept(&id);
    (s, id)
}

#[test]
fn accept_pays_seller_and_releases_units() {
    let (s, id) = active();
    let d = s.app.get_deal(&id);
    assert_eq!(d.status, Status::Active);
    assert_eq!(d.units_released, 1_000);
    assert_eq!(d.next_due, START + INTERVAL);
    assert_eq!(s.token.balance(&s.terms.seller), 2_000 * U);
    assert_eq!(s.token.balance(&s.app.address), 0);
}

#[test]
fn full_payoff_releases_every_unit() {
    let (s, id) = active();
    for n in 1..=10 {
        s.app.pay(&id, &(1_000 * U));
        assert_eq!(s.app.get_deal(&id).units_released, 1_000 + 500 * n);
    }
    let d = s.app.get_deal(&id);
    assert_eq!(d.status, Status::Completed);
    assert_eq!(d.units_released, 6_000);
    assert_eq!(s.token.balance(&s.terms.seller), 12_000 * U);
    assert_eq!(s.app.try_pay(&id, &U), Err(Ok(Error::WrongStatus)));
}

#[test]
fn rounding_never_over_releases() {
    let mut s = setup();
    s.terms.total_units = 7;
    s.terms.price = 10;
    s.terms.down_payment = 0;
    s.terms.installment = 3;
    let id = s.app.create_deal(&s.terms);
    s.app.accept(&id);
    for (amount, units) in [(3, 2), (3, 4), (3, 6), (1, 7)] {
        s.app.pay(&id, &amount);
        assert_eq!(s.app.get_deal(&id).units_released, units);
    }
}

#[test]
fn paying_ahead_moves_due_date_but_part_payment_does_not() {
    let (s, id) = active();
    s.app.pay(&id, &(400 * U));
    assert_eq!(s.app.get_deal(&id).next_due, START + INTERVAL);
    s.app.pay(&id, &(2_600 * U));
    assert_eq!(s.app.get_deal(&id).next_due, START + 4 * INTERVAL);
}

#[test]
fn default_only_after_grace_and_buyer_keeps_paid_units() {
    let (s, id) = active();
    s.app.pay(&id, &(1_000 * U));
    let deadline = START + 2 * INTERVAL + GRACE;

    s.env.ledger().set_timestamp(deadline);
    assert_eq!(s.app.try_declare_default(&id), Err(Ok(Error::NotOverdue)));

    s.env.ledger().set_timestamp(deadline + 1);
    s.app.declare_default(&id);
    let d = s.app.get_deal(&id);
    assert_eq!(d.status, Status::Defaulted);
    assert_eq!(d.units_released, 1_500);
    assert_eq!(s.app.try_pay(&id, &U), Err(Ok(Error::WrongStatus)));
}

#[test]
fn late_payment_cures_before_default_is_declared() {
    let (s, id) = active();
    s.env.ledger().set_timestamp(START + INTERVAL + GRACE + 1);
    s.app.pay(&id, &(1_000 * U));
    assert_eq!(s.app.try_declare_default(&id), Err(Ok(Error::NotOverdue)));
}

#[test]
fn bad_amounts_are_rejected() {
    let (s, id) = active();
    for bad in [0, -1, 10_000 * U + 1] {
        assert_eq!(s.app.try_pay(&id, &bad), Err(Ok(Error::InvalidAmount)));
    }
}

#[test]
fn failed_transfer_releases_nothing() {
    let (s, id) = active();
    let other = Address::generate(&s.env);
    let balance = s.token.balance(&s.terms.buyer);
    s.token.transfer(&s.terms.buyer, &other, &balance);

    assert!(s.app.try_pay(&id, &(1_000 * U)).is_err());
    let d = s.app.get_deal(&id);
    assert_eq!(d.paid, 2_000 * U);
    assert_eq!(d.units_released, 1_000);
}

#[test]
fn nothing_works_without_the_right_signature() {
    let s = setup();
    let id = s.app.create_deal(&s.terms);
    s.env.set_auths(&[]);
    assert!(s.app.try_create_deal(&s.terms).is_err());
    assert!(s.app.try_accept(&id).is_err());
    assert!(s.app.try_cancel(&id).is_err());

    s.env.mock_all_auths();
    s.app.accept(&id);
    s.env.ledger().set_timestamp(START + 10 * INTERVAL);
    s.env.set_auths(&[]);
    assert!(s.app.try_pay(&id, &U).is_err());
    assert!(s.app.try_declare_default(&id).is_err());
}

#[test]
fn each_action_asks_the_right_party() {
    let s = setup();
    let id = s.app.create_deal(&s.terms);
    assert_eq!(s.env.auths()[0].0, s.terms.seller);
    s.app.accept(&id);
    assert_eq!(s.env.auths()[0].0, s.terms.buyer);
    s.app.pay(&id, &U);
    assert_eq!(s.env.auths()[0].0, s.terms.buyer);
    s.env.ledger().set_timestamp(START + 10 * INTERVAL);
    s.app.declare_default(&id);
    assert_eq!(s.env.auths()[0].0, s.terms.seller);
}

#[test]
fn cancel_only_before_acceptance() {
    let s = setup();
    let id = s.app.create_deal(&s.terms);
    s.app.cancel(&id);
    assert_eq!(s.app.try_accept(&id), Err(Ok(Error::WrongStatus)));

    let id2 = s.app.create_deal(&s.terms);
    assert_eq!(id2, id + 1);
    s.app.accept(&id2);
    assert_eq!(s.app.try_cancel(&id2), Err(Ok(Error::WrongStatus)));
}

#[test]
fn invalid_terms_and_unknown_deals_are_rejected() {
    let s = setup();
    let good = s.terms.clone();
    let bad = [
        Terms { buyer: good.seller.clone(), ..good.clone() },
        Terms { total_units: 0, ..good.clone() },
        Terms { price: 0, ..good.clone() },
        Terms { down_payment: -1, ..good.clone() },
        Terms { down_payment: good.price, ..good.clone() },
        Terms { installment: 0, ..good.clone() },
        Terms { installment: good.price - good.down_payment + 1, ..good.clone() },
        Terms { interval: 0, ..good.clone() },
        Terms { total_units: i128::MAX, ..good.clone() },
    ];
    for terms in bad {
        assert_eq!(s.app.try_create_deal(&terms), Err(Ok(Error::InvalidTerms)));
    }
    assert_eq!(s.app.try_get_deal(&99), Err(Ok(Error::DealNotFound)));
}

#[test]
fn installment_may_equal_the_balance_after_the_down_payment() {
    let mut s = setup();
    s.terms.installment = s.terms.price - s.terms.down_payment;
    let id = s.app.create_deal(&s.terms);
    s.app.accept(&id);
    s.app.pay(&id, &(10_000 * U));
    let deal = s.app.get_deal(&id);
    assert_eq!(deal.status, Status::Completed);
    assert_eq!(deal.units_released, s.terms.total_units);
}
