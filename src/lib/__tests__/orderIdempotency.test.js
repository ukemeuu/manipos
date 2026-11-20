import { describe, expect, it, vi } from 'vitest';
import {
    ensureOrderItemsPersisted,
    insertOrderWithIdempotency,
    makeOrderIdempotencyKey,
} from '../orderIdempotency';
import { insertOrderItems } from '../productCosting';
import { deduplicateCorruptedOrderItems } from '../posPrintService';

describe('orderIdempotency', () => {
    it('generates RFC 4122 v4 UUID keys', () => {
        const key = makeOrderIdempotencyKey();
        expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    });

    it('returns the existing order when 23505 idempotency_key conflict occurs', async () => {
        const maybeSingle = vi.fn().mockResolvedValue({
            data: { id: 'order-existing-1', ticket_number: '1316', created_at: '2026-11-19T15:00:00Z' },
            error: null,
        });
        const eq = vi.fn(() => ({ maybeSingle }));
        const selectLookup = vi.fn(() => ({ eq }));
        const singleInsert = vi.fn().mockResolvedValue({
            data: null,
            error: { code: '23505', message: 'duplicate key value violates unique constraint' },
        });
        const selectInsert = vi.fn(() => ({ single: singleInsert }));
        const insert = vi.fn(() => ({ select: selectInsert }));

        const supabaseMock = {
            from: vi.fn(() => ({
                insert,
                select: selectLookup,
            })),
        };

        const res = await insertOrderWithIdempotency(supabaseMock, {
            idempotency_key: '11111111-1111-4111-8111-111111111111',
            customer_name: 'Nena Orji',
        });

        expect(res.error).toBeNull();
        expect(res.deduplicated).toBe(true);
        expect(res.data.id).toBe('order-existing-1');
    });

    it('strips missing optional columns on PGRST204 and succeeds', async () => {
        const singleInsert = vi
            .fn()
            .mockResolvedValueOnce({
                data: null,
                error: { code: 'PGRST204', message: "Could not find the 'charges_breakdown' column of 'pos_orders' in the schema cache" },
            })
            .mockResolvedValueOnce({
                data: { id: 'order-new-1', ticket_number: '1320' },
                error: null,
            });
        const insert = vi.fn(() => ({ select: vi.fn(() => ({ single: singleInsert })) }));
        const supabaseMock = { from: vi.fn(() => ({ insert })) };

        const res = await insertOrderWithIdempotency(supabaseMock, {
            customer_name: 'Nena Orji',
            charges_breakdown: [],
        });

        expect(res.error).toBeNull();
        expect(res.deduplicated).toBe(false);
        expect(res.data.id).toBe('order-new-1');
        expect(insert).toHaveBeenCalledTimes(2);
        expect(insert.mock.calls[1][0][0]).not.toHaveProperty('charges_breakdown');
    });

    it('skips inserting items if order already has persisted line items', async () => {
        const limit = vi.fn().mockResolvedValue({ data: [{ id: 'item-1' }], error: null });
        const eq = vi.fn(() => ({ limit }));
        const select = vi.fn(() => ({ eq }));
        const supabaseMock = { from: vi.fn(() => ({ select })) };
        const insertItemsFn = vi.fn();

        const res = await ensureOrderItemsPersisted(
            supabaseMock,
            'order-existing-1',
            [{ order_id: 'order-existing-1', item_name: 'Jollof Rice', quantity: 1, price: 1000 }],
            insertItemsFn
        );

        expect(res.skipped).toBe(true);
        expect(insertItemsFn).not.toHaveBeenCalled();
    });

    it('normalizes mismatched object keys when inserting cart items + delivery/package fee rows', async () => {
        const insert = vi.fn().mockResolvedValue({ error: null });
        const supabaseMock = { from: vi.fn(() => ({ insert })) };

        const res = await insertOrderItems(supabaseMock, [
            {
                order_id: 'ord-1',
                item_name: 'Jollof Rice',
                quantity: 1,
                price: 750,
                cost_price: 200,
                cogs_percent: 25,
                commission_percent: 0,
                discount_amount: 0,
            },
            {
                order_id: 'ord-1',
                item_name: 'Delivery Fee',
                quantity: 1,
                price: 200,
                instructions: 'Distance: 2.0 km',
                status: 'Pending',
            },
        ]);

        expect(res.error).toBeNull();
        expect(insert).toHaveBeenCalledTimes(1);
        const sentRows = insert.mock.calls[0][0];
        expect(sentRows).toHaveLength(2);
        expect(Object.keys(sentRows[0]).sort()).toEqual(Object.keys(sentRows[1]).sort());
        expect(sentRows[1].cogs_percent).toBe(0);
        expect(sentRows[1].discount_amount).toBe(0);
    });

    it('deduplicates corrupted double-inserted order items when raw sum is 2x totalAmount', () => {
        const duplicated = [
            { item_name: 'Nigerian Party Jollof rice', quantity: 1, price: 750, instructions: '' },
            { item_name: 'Efo riro Soup', quantity: 1, price: 1490, instructions: 'Fried / Stewed Chicken' },
            { item_name: 'Nigerian Party Jollof rice', quantity: 1, price: 750, instructions: '' },
            { item_name: 'Efo riro Soup', quantity: 1, price: 1490, instructions: 'Fried / Stewed Chicken' },
        ];
        const cleaned = deduplicateCorruptedOrderItems(duplicated, 2240, 0);
        expect(cleaned).toHaveLength(2);

        const legitimate = deduplicateCorruptedOrderItems(duplicated, 4480, 0);
        expect(legitimate).toHaveLength(4);
    });
});
