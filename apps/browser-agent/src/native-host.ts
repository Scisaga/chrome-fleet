#!/usr/local/bin/node
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';

// Chrome supplies the caller origin as argv[2]. Only the pinned extension
// may speak to the private Agent socket. No TCP listener or secret on argv.
const { id } = JSON.parse(readFileSync('/opt/fleet/extension.json', 'utf8'));
if (process.argv[2] !== 'chrome-extension://' + id + '/') process.exit(1);
const socket = connect('/tmp/fleet-runtime/extension.sock');
socket.on('error', () => process.exit(1));
socket.on('close', () => process.exit(0));
process.stdout.on('error', () => process.exit(1));
process.stdin.pipe(socket).pipe(process.stdout);
