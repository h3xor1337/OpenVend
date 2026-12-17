INSERT INTO products (id,shop_id,name,slug,description,visibility,delivery_type,sort_order) SELECT 'sellapp-389449',id,'AION2 30Days Automation Tool','product-1793372303','<blockquote><p><strong>30 DAYS ACCESS – FULL FEATURES</strong></p><p><strong>PRODUCT FEATURES</strong></p></blockquote><ul><li><p>Auto Gathering</p></li><li><p>Auto Quests</p></li><li><p>Auto Dungeons / Abyss Farming</p></li><li><p>Shugo Minigames</p></li><li><p>Automatic Auction Listing</p></li><li><p>Automatic Gathering Filter</p></li><li><p>Automatic Abyss Entry</p></li><li><p> Use Any Outfit for Free</p></li></ul><p></p><p>SUPPORTED SERVERS</p><ul><li><p>Korean Server</p></li><li><p>Taiwan Server</p></li><li><p>Global / Steam Server</p></li></ul>','hidden','serials',1 FROM shops WHERE name='Hexor Services' AND (SELECT count(*) FROM shops)=1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-421111',shop_id,id,'Default',4000,1,NULL,1 FROM products WHERE id='sellapp-389449' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO products (id,shop_id,name,slug,description,visibility,delivery_type,sort_order) SELECT 'sellapp-389451',id,'AION2 7Days Automation Tool','product-1793373279','<blockquote><p><strong>7 DAYS ACCESS – FULL FEATURES</strong></p><p><strong>PRODUCT FEATURES</strong></p></blockquote><ul><li><p>Auto Gathering</p></li><li><p>Auto Quests</p></li><li><p>Automatic Auction Listing</p></li><li><p><s>Auto Dungeons / Abyss Farming – Not Included</s></p></li><li><p><s>Shugo Minigames – Not Included</s></p></li><li><p><s>Automatic Gathering Filter – Not Included</s></p></li><li><p><s>Automatic Abyss Entry – Not Included</s></p></li><li><p><s>Use Any Outfit for Free – Not Included</s></p></li></ul><p></p><p><strong>SUPPORTED SERVERS</strong></p><ul><li><p>Korean Server</p></li><li><p>Taiwan Server</p></li><li><p>Global / Steam Server</p></li></ul>','hidden','serials',2 FROM shops WHERE name='Hexor Services' AND (SELECT count(*) FROM shops)=1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-421113',shop_id,id,'Default',1500,1,NULL,1 FROM products WHERE id='sellapp-389451' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO products (id,shop_id,name,slug,description,visibility,delivery_type,sort_order) SELECT 'sellapp-390386',id,'Evicted - Triggerbot','product-1793714535','<p>Access Explore Hold and Toggle activation, firing modes, configurable delays, movement options and saved presets. Review the available settings before selecting your access period.</p>','hidden','serials',3 FROM shops WHERE name='Hexor Services' AND (SELECT count(*) FROM shops)=1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422382',shop_id,id,'1 Day Key',495,1,NULL,1 FROM products WHERE id='sellapp-390386' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422384',shop_id,id,'7 Days Key',1495,1,NULL,2 FROM products WHERE id='sellapp-390386' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422385',shop_id,id,'30 Days Key',2995,1,NULL,3 FROM products WHERE id='sellapp-390386' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO products (id,shop_id,name,slug,description,visibility,delivery_type,sort_order) SELECT 'sellapp-390401',id,'Hexor - AI Aim','product-1793721187','<p>7D AI Aim</p>','hidden','serials',4 FROM shops WHERE name='Hexor Services' AND (SELECT count(*) FROM shops)=1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422393',shop_id,id,'7D AI Aim',2395,1,NULL,1 FROM products WHERE id='sellapp-390401' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422395',shop_id,id,'30D Aim Aim',4495,1,NULL,2 FROM products WHERE id='sellapp-390401' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422396',shop_id,id,'1Y AI Aim',12999,1,NULL,3 FROM products WHERE id='sellapp-390401' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422398',shop_id,id,'Lifetime',34999,1,NULL,4 FROM products WHERE id='sellapp-390401' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO products (id,shop_id,name,slug,description,visibility,delivery_type,sort_order) SELECT 'sellapp-390435',id,'Evicted - Spoofer','product-1793745556','<p>Evicted - Spoofer</p>','hidden','serials',5 FROM shops WHERE name='Hexor Services' AND (SELECT count(*) FROM shops)=1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422432',shop_id,id,'1 time Spoof',1995,1,NULL,1 FROM products WHERE id='sellapp-390435' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-422433',shop_id,id,'Lifetime use Spoofer',6495,1,NULL,2 FROM products WHERE id='sellapp-390435' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO products (id,shop_id,name,slug,description,visibility,delivery_type,sort_order) SELECT 'sellapp-391038',id,'AION2 VK-Multi Instances','product-1794116490','<p>Focused on multi-instance gaming with kernel-level process isolation, extreme anti-ban, super optimization, unlimited multi-instance compatibility, and full network compatibility.</p>','hidden','serials',6 FROM shops WHERE name='Hexor Services' AND (SELECT count(*) FROM shops)=1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-423129',shop_id,id,'Default',800,1,NULL,1 FROM products WHERE id='sellapp-391038' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO products (id,shop_id,name,slug,description,visibility,delivery_type,sort_order) SELECT 'sellapp-391717',id,'WoW Forever Automation tool','product-1794244994','<p>WoW: Forever Automation Tool</p>','hidden','serials',7 FROM shops WHERE name='Hexor Services' AND (SELECT count(*) FROM shops)=1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-423838',shop_id,id,'Dual Clients Version',3500,1,NULL,1 FROM products WHERE id='sellapp-391717' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-423839',shop_id,id,'Single Client Version',2000,1,NULL,2 FROM products WHERE id='sellapp-391717' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-427185',shop_id,id,'Vanguard Version',7500,1,NULL,3 FROM products WHERE id='sellapp-391717' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO products (id,shop_id,name,slug,description,visibility,delivery_type,sort_order) SELECT 'sellapp-395389',id,'AION2: HEXOR-BLAZE','product-1796278966','<p>Full Aion2 Automation</p>','hidden','serials',8 FROM shops WHERE name='Hexor Services' AND (SELECT count(*) FROM shops)=1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-427980',shop_id,id,'AION2: HEXOR-BLAZE Single Client',3000,1,NULL,1 FROM products WHERE id='sellapp-395389' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO product_variants (id,shop_id,product_id,name,price_cents,min_quantity,max_quantity,sort_order) SELECT 'sellapp-427981',shop_id,id,'AION2: HEXOR-BLAZE Multi-Accounts',4000,1,NULL,2 FROM products WHERE id='sellapp-395389' ON CONFLICT DO NOTHING;
