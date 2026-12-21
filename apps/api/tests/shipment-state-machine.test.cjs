'use strict';

const assert = require('node:assert/strict');
const { describe, test } = require('node:test');

require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });

const {
    SHIPMENT_STATUSES,
    SHIPMENT_TRANSITIONS,
    DEFAULT_MAX_DELIVERY_ATTEMPTS,
    isTerminalShipmentStatus,
    isActiveShipmentStatus,
    canCreateShipment,
    assertCanCreateShipment,
    canTransitionShipment,
    assertShipmentTransition,
    getAllowedNextStatuses,
    resolveCancelShipmentTarget
} = require('../src/modules/shipment/shipment-state-machine');

describe('Shipment State Machine - Transition Table', () => {
    test('allows every declared valid transition under normal attempt counts', () => {
        for (const from of SHIPMENT_STATUSES) {
            for (const to of SHIPMENT_TRANSITIONS[from]) {
                const res = canTransitionShipment(from, to, { attemptCount: 1, maxDeliveryAttempts: 3 });
                assert.equal(res.allowed, true, `Expected ${from} -> ${to} to be allowed`);
                assert.doesNotThrow(() =>
                    assertShipmentTransition(from, to, { attemptCount: 1, maxDeliveryAttempts: 3 })
                );
            }
        }
    });

    test('rejects every undeclared transition including self-transitions and terminal exits', () => {
        for (const from of SHIPMENT_STATUSES) {
            const allowedSet = new Set(SHIPMENT_TRANSITIONS[from]);
            for (const to of SHIPMENT_STATUSES) {
                if (allowedSet.has(to)) continue;
                const res = canTransitionShipment(from, to, { attemptCount: 1, maxDeliveryAttempts: 3 });
                assert.equal(res.allowed, false, `Expected ${from} -> ${to} to be rejected`);
                assert.throws(
                    () => assertShipmentTransition(from, to, { attemptCount: 1, maxDeliveryAttempts: 3 }),
                    (err) => err.statusCode === 409 && typeof err.code === 'string'
                );
            }
        }
    });

    test('terminal statuses have no outgoing transitions and are marked inactive', () => {
        for (const status of ['DELIVERED', 'RETURNED', 'CANCELLED']) {
            assert.equal(isTerminalShipmentStatus(status), true);
            assert.equal(isActiveShipmentStatus(status), false);
            assert.deepEqual(getAllowedNextStatuses(status), []);
        }
        for (const status of ['PENDING_ASSIGN', 'ASSIGNED', 'PICKED_UP', 'IN_TRANSIT', 'DELIVERY_FAILED', 'RETURNING']) {
            assert.equal(isTerminalShipmentStatus(status), false);
            assert.equal(isActiveShipmentStatus(status), true);
        }
    });
});

describe('Shipment State Machine - Creation Guard', () => {
    test('allows creation when order is PREPARING or COMPLETED with CASH (PENDING or PAID)', () => {
        for (const status of ['PREPARING', 'COMPLETED']) {
            for (const paymentStatus of ['PENDING', 'PAID']) {
                const res = canCreateShipment({ status, paymentMethod: 'CASH', paymentStatus });
                assert.equal(res.allowed, true);
                assert.doesNotThrow(() =>
                    assertCanCreateShipment({ status, paymentMethod: 'CASH', paymentStatus })
                );
            }
        }
    });

    test('allows creation when order is PREPARING or COMPLETED with online payment PAID', () => {
        for (const status of ['PREPARING', 'COMPLETED']) {
            for (const paymentMethod of ['BANK_TRANSFER', 'VIET_QR', 'MOMO', 'VNPAY']) {
                const res = canCreateShipment({ status, paymentMethod, paymentStatus: 'PAID' });
                assert.equal(res.allowed, true);
                assert.doesNotThrow(() =>
                    assertCanCreateShipment({ status, paymentMethod, paymentStatus: 'PAID' })
                );
            }
        }
    });

    test('rejects creation when order is not ready (PENDING, PROCESSING, CANCELLED)', () => {
        for (const status of ['PENDING', 'PROCESSING', 'CANCELLED']) {
            const res = canCreateShipment({ status, paymentMethod: 'CASH', paymentStatus: 'PENDING' });
            assert.equal(res.allowed, false);
            assert.equal(res.code, 'ORDER_NOT_READY_FOR_SHIPMENT');
            assert.throws(
                () => assertCanCreateShipment({ status, paymentMethod: 'CASH', paymentStatus: 'PENDING' }),
                (err) => err.statusCode === 409 && err.code === 'ORDER_NOT_READY_FOR_SHIPMENT'
            );
        }
    });

    test('rejects creation when online payment is not PAID (PENDING, FAILED, REFUNDED)', () => {
        for (const paymentMethod of ['BANK_TRANSFER', 'VIET_QR', 'MOMO', 'VNPAY']) {
            for (const paymentStatus of ['PENDING', 'FAILED', 'REFUNDED']) {
                const res = canCreateShipment({ status: 'COMPLETED', paymentMethod, paymentStatus });
                assert.equal(res.allowed, false);
                assert.equal(res.code, 'ORDER_PAYMENT_NOT_ELIGIBLE');
            }
        }
    });

    test('rejects creation when CASH payment is FAILED or REFUNDED, or paymentMethod missing', () => {
        for (const paymentStatus of ['FAILED', 'REFUNDED']) {
            const res = canCreateShipment({ status: 'COMPLETED', paymentMethod: 'CASH', paymentStatus });
            assert.equal(res.allowed, false);
            assert.equal(res.code, 'ORDER_PAYMENT_NOT_ELIGIBLE');
        }
        const missingMethod = canCreateShipment({ status: 'COMPLETED', paymentMethod: null, paymentStatus: 'PAID' });
        assert.equal(missingMethod.allowed, false);
        assert.equal(missingMethod.code, 'ORDER_PAYMENT_NOT_ELIGIBLE');
    });

    test('rejects creation when order already has an active shipment', () => {
        const res = canCreateShipment({
            status: 'COMPLETED',
            paymentMethod: 'CASH',
            paymentStatus: 'PENDING',
            hasActiveShipment: true
        });
        assert.equal(res.allowed, false);
        assert.equal(res.code, 'ACTIVE_SHIPMENT_EXISTS');
    });
});

describe('Shipment State Machine - Cancel & Return Guard', () => {
    test('direct cancel is allowed before pickup (PENDING_ASSIGN, ASSIGNED)', () => {
        assert.equal(resolveCancelShipmentTarget('PENDING_ASSIGN'), 'CANCELLED');
        assert.equal(resolveCancelShipmentTarget('ASSIGNED'), 'CANCELLED');
        assert.doesNotThrow(() => assertShipmentTransition('PENDING_ASSIGN', 'CANCELLED'));
        assert.doesNotThrow(() => assertShipmentTransition('ASSIGNED', 'CANCELLED'));
    });

    test('cancel during PICKED_UP, IN_TRANSIT, or DELIVERY_FAILED must transition to RETURNING', () => {
        for (const status of ['PICKED_UP', 'IN_TRANSIT', 'DELIVERY_FAILED']) {
            assert.equal(resolveCancelShipmentTarget(status), 'RETURNING');
            assert.doesNotThrow(() => assertShipmentTransition(status, 'RETURNING'));

            const directCancel = canTransitionShipment(status, 'CANCELLED');
            assert.equal(directCancel.allowed, false);
            assert.equal(directCancel.code, 'CANCEL_REQUIRES_RETURNING');
            assert.throws(
                () => assertShipmentTransition(status, 'CANCELLED'),
                (err) => err.statusCode === 409 && err.code === 'CANCEL_REQUIRES_RETURNING'
            );
        }
    });

    test('cannot cancel when already DELIVERED, RETURNING, RETURNED, or CANCELLED', () => {
        for (const status of ['DELIVERED', 'RETURNING', 'RETURNED', 'CANCELLED']) {
            assert.throws(
                () => resolveCancelShipmentTarget(status),
                (err) => err.statusCode === 409 && err.code === 'CANNOT_CANCEL_SHIPMENT'
            );
        }
    });
});

describe('Shipment State Machine - Max Delivery Attempts Guard', () => {
    test('allows redelivery (ASSIGNED or IN_TRANSIT) when attemptCount < maxDeliveryAttempts', () => {
        const max = DEFAULT_MAX_DELIVERY_ATTEMPTS;
        assert.deepEqual(getAllowedNextStatuses('DELIVERY_FAILED', { attemptCount: max - 1, maxDeliveryAttempts: max }), [
            'ASSIGNED',
            'IN_TRANSIT',
            'RETURNING'
        ]);
        assert.doesNotThrow(() =>
            assertShipmentTransition('DELIVERY_FAILED', 'ASSIGNED', { attemptCount: max - 1, maxDeliveryAttempts: max })
        );
        assert.doesNotThrow(() =>
            assertShipmentTransition('DELIVERY_FAILED', 'IN_TRANSIT', { attemptCount: max - 1, maxDeliveryAttempts: max })
        );
    });

    test('only allows RETURNING when attemptCount >= maxDeliveryAttempts', () => {
        for (const attemptCount of [DEFAULT_MAX_DELIVERY_ATTEMPTS, DEFAULT_MAX_DELIVERY_ATTEMPTS + 1]) {
            assert.deepEqual(getAllowedNextStatuses('DELIVERY_FAILED', { attemptCount }), ['RETURNING']);

            for (const redeliveryTarget of ['ASSIGNED', 'IN_TRANSIT']) {
                const res = canTransitionShipment('DELIVERY_FAILED', redeliveryTarget, { attemptCount });
                assert.equal(res.allowed, false);
                assert.equal(res.code, 'MAX_DELIVERY_ATTEMPTS_EXCEEDED');
                assert.throws(
                    () => assertShipmentTransition('DELIVERY_FAILED', redeliveryTarget, { attemptCount }),
                    (err) => err.statusCode === 409 && err.code === 'MAX_DELIVERY_ATTEMPTS_EXCEEDED'
                );
            }

            assert.doesNotThrow(() =>
                assertShipmentTransition('DELIVERY_FAILED', 'RETURNING', { attemptCount })
            );
        }
    });

    test('respects custom maxDeliveryAttempts and rejects invalid attempt config', () => {
        assert.deepEqual(getAllowedNextStatuses('DELIVERY_FAILED', { attemptCount: 1, maxDeliveryAttempts: 1 }), [
            'RETURNING'
        ]);
        assert.throws(
            () => canTransitionShipment('DELIVERY_FAILED', 'RETURNING', { attemptCount: -1 }),
            (err) => err.statusCode === 400 && err.code === 'INVALID_ATTEMPT_CONFIG'
        );
        assert.throws(
            () => canTransitionShipment('DELIVERY_FAILED', 'RETURNING', { maxDeliveryAttempts: 0 }),
            (err) => err.statusCode === 400 && err.code === 'INVALID_ATTEMPT_CONFIG'
        );
    });
});
