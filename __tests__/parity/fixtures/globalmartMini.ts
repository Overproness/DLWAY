// GlobalMart Mini — the exact CSVs of feature-parity-pipelines/01-reference-datasets.md §1, byte for byte (the leading and trailing spaces in C002's name are a deliberate defect).
// Generated from that file; the golden numbers in 90-golden-test-cases.md are computed from exactly these rows.

export const customersCsv = `cust_id,name,segment,region,city,country,signup_date,birth_date,email,loyalty_tier
C001,Alice Brown,Consumer,East,New York,USA,2023-01-15,1985-03-02,alice@x.com,Gold
C002,  bob smith ,Corporate,West,Seattle,USA,2023-02-20,1990-07-19,BOB@Y.COM,Silver
C003,Chen Wei,Consumer,Asia,Shanghai,China,2023-03-05,1978-11-30,chen@z.cn,
C004,Diana Prince,Home Office,East,Boston,USA,2023-03-18,1992-05-25,diana@x.com,Gold
C005,Élodie Martin,Corporate,Europe,Paris,France,2023-04-01,1988-01-09,elodie@fr.fr,Bronze
C006,Farid Khan,Consumer,Asia,Karachi,Pakistan,2023-05-12,2000-12-12,farid@pk.pk,Silver
C001,Alice Brown,Consumer,East,New York,USA,2023-01-15,1985-03-02,alice@x.com,Gold
C008,Gina Lopez,Home Office,West,Denver,USA,2023-06-30,1995-09-14,gina@x.com,Bronze
`;

export const productsCsv = `prod_id,product_name,category,sub_category,unit_cost,list_price
P01,Laptop Pro 14,Technology,Computers,800,1200
P02,Office Chair,Furniture,Chairs,90,150
P03,Desk Lamp,Furniture,Lighting,12,25
P04,Wireless Mouse,Technology,Accessories,8,20
P05,Notebook A5 Pack,Office Supplies,Paper,2,5
P06,Standing Desk,Furniture,Desks,250,450
`;

export const ordersCsv = `order_id,order_date,ship_date,cust_id,prod_id,store_id,qty,unit_price,discount,ship_mode,status
O1001,2024-01-05,2024-01-07,C001,P01,S1,1,1200,0.00,Standard,Delivered
O1002,2024-01-17,2024-01-18,C002,P02,S2,4,150,0.10,Express,Delivered
O1003,2024-02-02,2024-02-06,C003,P04,S3,10,20,0.00,Standard,Delivered
O1004,2024-02-14,2024-02-15,C001,P03,S1,2,25,0.00,Express,Delivered
O1005,2024-03-03,2024-03-08,C004,P01,S1,2,1200,0.05,Standard,Returned
O1006,2024-03-21,,C005,P05,S4,50,5,0.20,Standard,Cancelled
O1007,2024-04-09,2024-04-11,C006,P02,S3,1,150,0.00,Standard,Delivered
O1008,2024-04-30,2024-05-02,C002,P04,S2,5,20,0.00,Express,Delivered
O1009,2024-05-15,2024-05-20,C003,P01,S3,1,1150,0.00,Standard,Delivered
O1010,2024-05-28,2024-05-29,C009,P03,S2,3,25,0.00,Express,Delivered
O1011,2024-06-10,2024-06-12,C004,P05,S1,20,5,0.00,Standard,Delivered
O1012,2024-06-25,2024-06-27,C001,P02,S1,2,150,0.10,Express,Delivered
`;

export const storesCsv = `store_id,store_name,city,country,sqft
S1,NYC Flagship,New York,USA,12000
S2,Seattle Hub,Seattle,USA,8000
S3,Shanghai Mall,Shanghai,China,10000
S4,Paris Rive,Paris,France,5000
S5,Berlin Popup,Berlin,Germany,2000
`;

export const returnsCsv = `order_id,return_date,reason,refund_amount
O1005,2024-03-15,Defective,2280
O1003,2024-02-20,Wrong item,40
`;

export const targetsCsv = `region,2024-Q1,2024-Q2
East,3000,2000
West,600,300
Asia,1500,1000
Europe,300,200
`;

export const employeesCsv = `emp_id,name,manager_id,title,region_responsibility
E1,Grace Hopper,,CEO,
E2,Ken Thompson,E1,VP Sales,
E3,Ada Lovelace,E1,VP Ops,
E4,Linus Torvalds,E2,Mgr East,East
E5,Margaret Hamilton,E2,Mgr West,West
E6,Tim Berners-Lee,E2,Mgr Asia,Asia
E7,Barbara Liskov,E3,Analyst,
E8,Dennis Ritchie,E4,Rep East,East
`;

export const fx_ratesCsv = `rate_date,eur_usd
2024-01-01,1.10
2024-02-15,1.08
2024-04-01,1.07
2024-06-01,1.09
`;

export const securityCsv = `user_email,region
east.manager@globalmart.test,East
west.manager@globalmart.test,West
asia.manager@globalmart.test,Asia
ceo@globalmart.test,*
`;

export const product_aliasesCsv = `alias
Ofice Chair
Laptop Pro14
Desk Lamps
Wireles Mouse
Ergonomic Footrest
`;

export const MINI_CSV = { customers: customersCsv, products: productsCsv, orders: ordersCsv, stores: storesCsv, returns: returnsCsv, targets: targetsCsv, employees: employeesCsv, fx_rates: fx_ratesCsv, security: securityCsv, product_aliases: product_aliasesCsv } as const;
export type MiniTable = keyof typeof MINI_CSV;
