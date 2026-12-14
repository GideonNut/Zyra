#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
};

#[contractevent]
pub struct Issued {
    #[topic]
    pub id: BytesN<32>,
    pub commitment: BytesN<32>,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub id: BytesN<32>,
    pub payment: BytesN<32>,
}

#[contracttype]
#[derive(Clone)]
pub struct Invoice {
    pub commitment: BytesN<32>,
    pub created_at: u64,
    pub settlement: Option<BytesN<32>>,
    pub paid_at: Option<u64>,
}

#[contracttype]
enum Key {
    Recorder,
    Invoice(BytesN<32>),
    Payment(BytesN<32>),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    DuplicateInvoice = 1,
    UnknownInvoice = 2,
    AlreadyPaid = 3,
    PaymentReused = 4,
    EmptyDigest = 5,
}

#[contract]
pub struct Registry;

fn authorize(env: &Env) {
    Registry::recorder(env.clone()).require_auth();
    env.storage().instance().extend_ttl(100_000, 500_000);
}

fn store(env: &Env, key: &Key, invoice: &Invoice) {
    let storage = env.storage().persistent();
    storage.set(key, invoice);
    storage.extend_ttl(key, 100_000, 500_000);
}

#[contractimpl]
impl Registry {
    pub fn __constructor(env: Env, recorder: Address) {
        recorder.require_auth();
        env.storage().instance().set(&Key::Recorder, &recorder);
    }

    pub fn recorder(env: Env) -> Address {
        env.storage().instance().get(&Key::Recorder).unwrap()
    }

    pub fn rotate(env: Env, next: Address) {
        authorize(&env);
        next.require_auth();
        env.storage().instance().set(&Key::Recorder, &next);
    }

    /// Record a commitment to the immutable terms of a Zyra invoice.
    pub fn issue(env: Env, id: BytesN<32>, commitment: BytesN<32>) -> Result<(), Error> {
        authorize(&env);
        let zero = BytesN::<32>::from_array(&env, &[0; 32]);
        if id == zero || commitment == zero {
            return Err(Error::EmptyDigest);
        }
        let key = Key::Invoice(id.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::DuplicateInvoice);
        }
        store(&env, &key, &Invoice {
            commitment: commitment.clone(),
            created_at: env.ledger().timestamp(),
            settlement: None,
            paid_at: None,
        });
        Issued { id, commitment }.publish(&env);
        Ok(())
    }

    /// The recorder must verify payment off-chain before submitting its digest.
    pub fn settle(env: Env, id: BytesN<32>, payment: BytesN<32>) -> Result<(), Error> {
        authorize(&env);
        if payment == BytesN::<32>::from_array(&env, &[0; 32]) {
            return Err(Error::EmptyDigest);
        }
        let mut invoice = Self::get(env.clone(), id.clone()).ok_or(Error::UnknownInvoice)?;
        if invoice.settlement.is_some() {
            return Err(Error::AlreadyPaid);
        }
        let used = Key::Payment(payment.clone());
        let storage = env.storage().persistent();
        if storage.has(&used) {
            return Err(Error::PaymentReused);
        }
        storage.set(&used, &id);
        storage.extend_ttl(&used, 100_000, 500_000);
        invoice.settlement = Some(payment.clone());
        invoice.paid_at = Some(env.ledger().timestamp());
        store(&env, &Key::Invoice(id.clone()), &invoice);
        Settled { id, payment }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: BytesN<32>) -> Option<Invoice> {
        env.storage().persistent().get(&Key::Invoice(id))
    }
}
