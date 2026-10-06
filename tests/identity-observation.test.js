import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeIdentityObservation,IDENTITY_OBSERVATION_SCHEMA} from '../src/identity-observation.js';

test('OIDC observation retains protocol metadata but never raw tokens or identity values',()=>{
  const raw={
    access_token:'SYNTHETIC-OIDC-ACCESS-TOKEN',
    id_token:'SYNTHETIC-OIDC-ID-TOKEN',
    refresh_token:'SYNTHETIC-OIDC-REFRESH-TOKEN'
  };
  const obs=normalizeIdentityObservation({
    protocol:'oidc',
    issuer:'https://idp.synthetic.example',
    audience:'synthetic-client',
    flow:'authorization-code-pkce',
    scopes:['openid','profile'],
    claims:{sub:'SYNTHETIC-SUBJECT',email:'synthetic.user@example.test',role:'customer'},
    rawMessage:raw
  });
  const serialized=JSON.stringify(obs);
  assert.equal(obs.schema,IDENTITY_OBSERVATION_SCHEMA);
  assert.equal(obs.protocol,'oidc');
  assert.equal(obs.claims.role,'customer');
  assert.equal(serialized.includes('SYNTHETIC-OIDC-ACCESS-TOKEN'),false);
  assert.equal(serialized.includes('SYNTHETIC-OIDC-ID-TOKEN'),false);
  assert.equal(serialized.includes('synthetic.user@example.test'),false);
  assert.equal(serialized.includes('SYNTHETIC-SUBJECT'),false);
  assert.equal(obs.rawMessage.present,true);
});

test('SAML observation hashes raw assertion material and redacts identity claims',()=>{
  const obs=normalizeIdentityObservation({
    protocol:'saml',
    issuer:'https://sso.synthetic.example',
    audience:'synthetic-sp',
    flow:'http-post',
    claims:{name:'Synthetic Customer',email:'customer@example.test',role:'admin'},
    rawMessage:'<samlp:Response><saml:Assertion>synthetic-secret-assertion</saml:Assertion></samlp:Response>'
  });
  const serialized=JSON.stringify(obs);
  assert.equal(obs.protocol,'saml');
  assert.equal(serialized.includes('synthetic-secret-assertion'),false);
  assert.equal(serialized.includes('customer@example.test'),false);
  assert.equal(serialized.includes('Synthetic Customer'),false);
  assert.equal(obs.rawMessage.sha256.length,64);
});

test('unsupported identity protocols fail closed',()=>{
  assert.throws(()=>normalizeIdentityObservation({protocol:'ldap'}),/Unsupported identity protocol/);
});
