#!/usr/bin/env node
import '../src/product.js';
import { checkCredit } from '../src/credit.js';
import { main } from '../core/src/cli.js';

checkCredit();
await main();
