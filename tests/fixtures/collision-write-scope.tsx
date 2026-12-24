import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import CollisionsPage from "../../src/pages/CollisionsPage";
import type {Client} from "../../src/types";
import "../../src/styles.css";
const client:Client={id:"client",unitId:"T22",name:"Cliente de prueba",rentAmount:25,frequency:"daily",balance:50,advanceBalance:0,savings:7,installmentsPaid:2,installmentsRemaining:98,installmentsAgreed:100,createdAt:"2026-12-01",otherCharges:[{id:"unrelated",label:"Mantenimiento",amount:30}],status:"activo"};
function Fixture(){const[clients,setClients]=useState([client]);return <><output aria-label="Cargo sincronizado">{clients[0].otherCharges.reduce((sum,c)=>sum+c.amount,0)}</output><CollisionsPage clients={clients} payments={[]} dataOwnerUserId="11111111-1111-4111-8111-111111111111" onClientsChange={setClients} embedded syncInsuranceClaims={false} hideCreateForm initialExpandedId="case" focusedCaseId="case" initialCaseTab="balance" /></>;}
createRoot(document.getElementById("root")!).render(<Fixture/>);
