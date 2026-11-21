import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyAction, selectSafeActions } from '../src/exploration.js';
import { mergeSafetyPolicy } from '../src/policy.js';

// HD-08 option A: the safe-action classifier blocks destructive intent from every label
// source, in common languages, from link targets and from the configured policy terms, and
// no longer auto-clicks bare consent or permission buttons.

test('visible text that shows destructive intent blocks the control even with a benign aria-label', () => {
  assert.equal(classifyAction('Open menu', 'button', {text: 'Delete account'}), 'blocked-destructive');
  assert.equal(classifyAction('Details', 'a', {text: 'Pay now', href: '/details'}), 'blocked-destructive');
  const picked = selectSafeActions([
    {index: 0, locatorIndex: 0, visible: true, tag: 'button', text: 'Delete account', aria: 'Open menu', id: 'a'},
    {index: 1, locatorIndex: 1, visible: true, tag: 'button', text: 'Open menu', aria: '', id: 'b'}
  ], 5);
  assert.deepEqual(picked.map(action => action.id), ['b']);
});

test('destructive labels in other languages are blocked', () => {
  for (const label of ['Eliminar cuenta', 'Pagar ahora', 'Supprimer le compte', 'Se déconnecter', 'Jetzt kaufen', 'Konto löschen', 'Bestellung absenden', 'Excluir', 'Conferma ordine', 'Verwijderen', 'Удалить', 'احذف الحساب', 'الدفع', 'アカウントを削除', '删除', '결제하기']) {
    assert.equal(classifyAction(label), 'blocked-destructive', label);
  }
  for (const label of ['Ver detalles', 'Menu', 'Weiter', 'Suivant']) {
    assert.notEqual(classifyAction(label), 'blocked-destructive', label);
  }
});

test('link targets that name a destructive action are blocked', () => {
  for (const href of ['/account/delete', '/account/delete?id=1', '/logout', '/?action=signOut', '/orders/42/cancel', '/cart/checkout', '/billing%2Fpay', '/konto/l%C3%B6schen']) {
    assert.equal(classifyAction('Details', 'a', {href}), 'blocked-destructive', href);
  }
  assert.equal(classifyAction('Details', 'a', {href: 'javascript:void(0)'}), 'review-required');
  assert.equal(classifyAction('Product', 'a', {href: ' java\tscript:alert(1)'}), 'review-required');
  for (const href of ['/products/42', '/display/products', '#/login', 'https://owasp.org']) {
    assert.notEqual(classifyAction('Product', 'a', {href}), 'blocked-destructive', href);
  }
  // The href is judged only for links.
  assert.equal(classifyAction('Open menu', 'button', {href: '/logout'}), 'safe-candidate');
  const picked = selectSafeActions([
    {index: 0, locatorIndex: 0, visible: true, tag: 'a', text: 'My profile', aria: '', href: '/profile/delete'},
    {index: 1, locatorIndex: 1, visible: true, tag: 'a', text: 'My profile', aria: '', href: '/profile'}
  ], 5);
  assert.deepEqual(picked.map(action => action.href), ['/profile']);
});

test('bare consent and permission buttons are left for review; cookie banners are still dismissed', () => {
  for (const label of ['Accept', 'Allow', 'Agree', 'I consent', 'OK', 'Accept invitation', 'Allow notifications', 'Allow access']) {
    assert.equal(classifyAction(label), 'review-required', label);
  }
  for (const label of ['Accept all cookies', 'Allow cookies', 'OK, accept cookies', 'Got it', 'Dismiss', 'dismiss cookie message', 'No thanks']) {
    assert.equal(classifyAction(label), 'safe-candidate', label);
  }
  const picked = selectSafeActions([
    {index: 0, locatorIndex: 0, visible: true, tag: 'button', text: 'Allow', aria: '', id: 'grant'},
    {index: 1, locatorIndex: 1, visible: true, tag: 'button', text: 'Open menu', aria: '', id: 'menu'},
    {index: 2, locatorIndex: 2, visible: true, tag: 'button', text: 'Accept all cookies', aria: '', id: 'cookies'}
  ], 5);
  assert.deepEqual(picked.map(action => action.id), ['cookies', 'menu']);
});

test('policy blocked terms are enforced, including operator additions', () => {
  // "payment" is a policy term; "erase" only blocks when the policy adds it.
  assert.equal(classifyAction('Payment settings'), 'blocked-destructive');
  assert.equal(classifyAction('Erase data'), 'review-required');
  const policy = mergeSafetyPolicy({blockedTerms: ['erase']});
  assert.equal(classifyAction('Erase data', 'button', {blockedTerms: policy.blockedTerms}), 'blocked-destructive');
  const items = [{index: 0, locatorIndex: 0, visible: true, tag: 'a', text: 'Erase history', aria: '', href: '/history'}];
  assert.equal(selectSafeActions(items, 5).length, 1);
  assert.equal(selectSafeActions(items, 5, {blockedTerms: policy.blockedTerms}).length, 0);
});
