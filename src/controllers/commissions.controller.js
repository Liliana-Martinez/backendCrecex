//const { now } = require('moment');
const db = require('../db');

const today = new Date();
const dayOfWeek = today.getDay();
const lastSaturday = new Date(today);
lastSaturday.setDate(today.getDate() - ((dayOfWeek + 1) % 7)); //Calcula el sabado anterior al dia de la consulta
const nextFriday = new Date(lastSaturday);
nextFriday.setDate(lastSaturday.getDate() + 6); //Calcular el proximo viernes
//Formatear las fechas para enviar como parametros solo fecha y no con la hora
const formatDate = date => date.toISOString().split('T')[0];
const startDate = formatDate(lastSaturday);
const endDate = formatDate(nextFriday);

//Helper
function queryAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.query(sql, params, (err, result) => {
      if (err) return reject(err);
      resolve(result);
    });
  });
}

const getCommissionsByZone = async (idZona) => {
  //const collectionRate = Number(await getCollectionRate(idZona)) || 0;//Columna porcentaje de cobranza
  const collectionRateData = await getCollectionRate(idZona);
  const collectionRate = Number(collectionRateData?.collectionRate) || 0;
  const collectionExpenses = Number(await getCollectionExpenses(idZona)) || 0;//Columna gastos de cobranza
  const numberCredits = Number(await getTotalCredits(idZona)) || 0; //Numero de creditos
  const extras = Number(await getExtras(idZona)) || 0; //Extras*/

  const total = Number((collectionRate + collectionExpenses + numberCredits + extras).toFixed(2)) || 0;

  return {
    collectionRate,
    collectionExpenses,
    numberCredits,
    extras,
    total,
    totalExpected: collectionRateData?.totalExpected,
    totalCollected: collectionRateData?.totalCollected,
    collectionPercentage: collectionRateData?.collectionPercentage,
    commissionPercentage: collectionRateData?.commissionPercentage,
    promotor: collectionRateData?.promoter
  };
}

//Funcion para calcular la cantidad correspondiente al porcentaje de cobranza
async function getCollectionRate(idZona) {
  try {

    let collectionRate = 0; //porcentaje de cobranza
    let commissionPercentage = 0; //porcentaje de comision
    let percentage = 0; //porcentaje

    const getPromoter = `SELECT promotor FROM zonas WHERE idZona = ?`;
    const resultPromoter = await queryAsync(getPromoter, [idZona]);
    const promoter = resultPromoter[0]?.promotor || '';

    //Consulta para obtener la sumatoria de la columna "cantidad" de la tabla pagos (que hay en el rango sabado-viernes)
    const sumAmount = `
      SELECT SUM(cantidad) AS totalCantidad
      FROM pagos p
      INNER JOIN creditos c ON p.idCredito = c.idCredito
      INNER JOIN clientes cl ON c.idCliente = cl.idCliente
      WHERE
        c.estado IN('activo','pagado')
        AND cl.idZona = ?
        AND p.fechaEsperada BETWEEN ? AND ?
      `;
    const resultSumAmount = await queryAsync(sumAmount, [idZona,startDate,endDate]);
    const total = Number(resultSumAmount[0]?.totalCantidad) || 0;
    console.log('total: ', total);

    //Consulta para obtener la sumatoria de "cantidadPagada" que representa lo que al final cobraron en total en la semana las promotoras
    const sumAmountPaid = `
      SELECT
        SUM(cantidadPagada) AS totalPaidAmount,
        SUM(extras) AS totalExtras
      FROM pagos p
      INNER JOIN creditos c ON p.idCredito = c.idCredito
      INNER JOIN clientes cl ON c.idCliente = cl.idCliente
      WHERE
        c.estado IN ('activo', 'pagado')
        AND cl.idZona = ?
        AND p.fechaPagada BETWEEN ? AND ?
        AND p.estado IN ('pagado', 'incompleto', 'pagadoAtrasado', 'atraso')
      `;
    const resultSumAmountPaid = await queryAsync(sumAmountPaid, [idZona,startDate,endDate]);
    const amountPaid = Number(resultSumAmountPaid[0]?.totalPaidAmount) || 0;
    const extras = Number(resultSumAmountPaid[0]?.totalExtras) || 0;
    const totalPaid = amountPaid + extras;
    console.log('total pagado: ', totalPaid);

    //comparar el resultado de "cantidad" con "cantidadPagada" para obtener los porcentajes
    if (total > 0) { //Preguntar si este if es correcto
      //Conocer primero el porcentaje de lo que se entrego
      percentage = Number(((totalPaid * 100) / total).toFixed(2));
    }
    //Una vez conocido el % ver los rangos para obtener el porcentaje de cobranza
    if (percentage >= 100) {
      commissionPercentage = 8;
    } else if (percentage >= 90) {
      commissionPercentage = 7;
    } else if (percentage >= 80) {
      commissionPercentage = 6;
    } else if (percentage >= 70) {
      commissionPercentage = 5;
    } else if (percentage >= 60) {
      commissionPercentage = 4;
    } else if (percentage >= 50) {
      commissionPercentage = 3;
    } else if (percentage >= 40) {
      commissionPercentage = 2;
    } else if (percentage >= 30) {
      commissionPercentage = 1;
    } else {
      commissionPercentage = 0;
    }
    // Calcular la comisión
    collectionRate = Number(((totalPaid * commissionPercentage) / 100).toFixed(2));
    
    return {
        totalExpected: total,               // Lo que se debía cobrar
        totalCollected: totalPaid,          // Lo que realmente se cobró
        collectionPercentage: percentage,   // % al que cerró la promotora
        commissionPercentage,               // % de comisión que se le pagaraa
        collectionRate,                     // Comisión, dinerito :) ------
        promoter
    };

  } catch (error) {
    console.log("Error al obtener los gastos de cobranza.", error);
    throw error;
  }
}

//Funcion para calcular los gastos de cobranza por zona, es decir, por promotora
async function getCollectionExpenses(idZona) {
  
  let collectionExpenses = 0; //Gastos de cobranza

  //Consulta para obtener los recargos de la tabla 'creditos'
  const sumCreditSurcharges = `
    SELECT SUM(c.recargos) as totalRecargos
    FROM creditos c
    INNER JOIN clientes cl ON c.idCliente = cl.idCliente
    WHERE 
      c.estado = 'activo' 
      AND cl.idZona = ?
      AND c.fechaEntrega BETWEEN ? AND ?
  `;
  const resultSumCreditSurcharges = await queryAsync(sumCreditSurcharges, [idZona, startDate, endDate]);
  const creditSurcharges = Number(resultSumCreditSurcharges[0]?.totalRecargos) || 0;

  //Consulta para obtener los recargos de la tabla 'pagos'
  const sumPaymentSurcharges = `
    SELECT SUM(p.recargos) as totalRecargos
    FROM pagos p
    INNER JOIN creditos c ON p.idCredito = c.idCredito
    INNER JOIN clientes cl ON c.idCliente = cl.idCliente
    WHERE
      c.estado IN ('activo', 'pagado')
      AND cl.idZona = ?
      AND p.fechaPagada BETWEEN ? AND ?
    `;
  const resultPaymentSurcharges = await queryAsync(sumPaymentSurcharges, [idZona, startDate, endDate]);
  const paymentSurcharges = Number(resultPaymentSurcharges[0]?.totalRecargos) || 0;
  //console.log('recargos de la tabla creditos: ', paymentSurcharges);

  collectionExpenses = creditSurcharges + paymentSurcharges;
  
  return collectionExpenses;
}

//Funcion para obtener la cantidad de creditos que hubo por semana por zona
async function getTotalCredits(idZona) {
  const numberCredits = `
    SELECT COUNT(*) AS totalCredits
    FROM creditos c
    INNER JOIN clientes cl ON c.idCliente = cl.idCliente
    WHERE
      c.estado = 'activo'
      AND cl.idZona = ?
      AND c.fechaEntrega BETWEEN ? AND ?
  `;
  console.log('',startDate, endDate)
  const resultNumberCredits = await queryAsync(numberCredits, [idZona, startDate, endDate]);
  const totalCredits = (Number(resultNumberCredits[0]?.totalCredits) || 0) * 100;

  return totalCredits;
}

//Funcion para obtener los extras
async function getExtras(idZona) {
  
  let collectionRate = 0;
  let commissionPercentage = 0;
  let percentage = 0;

  //Consulta para obtener la sumatoria de la columna "cantidad" de la tabla pagos (que hay en el rango sabado-viernes)
  const sumAmount = `
    SELECT SUM(cantidad) AS totalCantidad
    FROM pagos p
    INNER JOIN creditos c ON p.idCredito = c.idCredito
    INNER JOIN clientes cl ON c.idCliente = cl.idCliente
        WHERE
          c.estado IN('activo','pagado')
          AND cl.idZona = ?
          AND p.fechaEsperada BETWEEN ? AND ?
  `;
  const resultSumAmount = await queryAsync(sumAmount, [idZona,startDate,endDate]);
  const total = Number(resultSumAmount[0]?.totalCantidad) || 0;

  //Consulta para obtener la sumatoria de "cantidadPagada" que representa lo que al final cobraron en total en la semana las promotoras
  const sumAmountPaid = `
    SELECT
      SUM(cantidadPagada) AS totalPaidAmount,
      SUM(extras) AS totalExtras
      FROM pagos p
      INNER JOIN creditos c ON p.idCredito = c.idCredito
      INNER JOIN clientes cl ON c.idCliente = cl.idCliente
      WHERE
        c.estado IN ('activo', 'pagado')
        AND cl.idZona = ?
        AND p.fechaPagada BETWEEN ? AND ?
        AND p.estado IN ('pagado', 'incompleto', 'pagadoAtrasado', 'atraso')
  `;
  const resultSumAmountPaid = await queryAsync(sumAmountPaid, [idZona,startDate,endDate]);
  const amountPaid = Number(resultSumAmountPaid[0]?.totalPaidAmount) || 0;
  const extras = Number(resultSumAmountPaid[0]?.totalExtras) || 0;
  const totalPaid = amountPaid + extras;

  //Obtener los pagos que son adelantos
  const advancePaymentQuery = `
    SELECT SUM(cantidadPagada) AS totalAmount
    FROM pagos p
    INNER JOIN creditos c ON p.idCredito = c.idCredito
    INNER JOIN clientes cl ON c.idCliente = cl.idCliente
    WHERE
      c.estado = 'pagado'
      AND cl.idZona = ?
      AND p.estado = 'adelantado'
      AND p.fechaPagada BETWEEN ? AND ?
  `;
  const resultAdvancePayment = await queryAsync(advancePaymentQuery, [idZona, startDate, endDate]);
  const advancePaymentAmount= Number(resultAdvancePayment[0]?.totalAmount) || 0;

  //comparar el resultado de "cantidad" con "cantidadPagada" para obtener los porcentajes
  if (total > 0) {
    //Conocer primero el porcentaje de lo que se entrego
    percentage = Number(((totalPaid * 100) / total).toFixed(2));
  }
  //Una vez conocido el % ver los rangos para obtener el porcentaje de cobranza
  if (percentage >= 100) {
    commissionPercentage = 8;
  } else if (percentage >= 90) {
    commissionPercentage = 7;
  } else if (percentage >= 80) {
    commissionPercentage = 6;
  } else if (percentage >= 70) {
    commissionPercentage = 5;
  } else if (percentage >= 60) {
    commissionPercentage = 4;
  } else if (percentage >= 50) {
    commissionPercentage = 3;
  } else if (percentage >= 40) {
    commissionPercentage = 2;
  } else if (percentage >= 30) {
    commissionPercentage = 1;
  } else {
    commissionPercentage = 0;
  }
  
  // Calcular la comisión
  collectionRate = Number(((advancePaymentAmount * commissionPercentage) / 100).toFixed(2));

  //Obtener los supervisores (no repetidos y no nulos) para guardarlos en una lista
  const supervisorsListQuery = `
    SELECT DISTINCT supervisor 
    FROM zonas
    WHERE supervisor IS NOT NULL AND supervisor != ''
    `;
  const supervisorsListResult = await queryAsync(supervisorsListQuery);

  //Crear la lista con los supervisores
  let supervisorsList = supervisorsListResult.map(row => row.supervisor);
  //console.log('Lista de supervisores: ', supervisorsList);

  //Consulta para obtener la promotora y la supervicion respecto al idZona 
  const staffQuery = `
    SELECT promotor, supervisor
    FROM zonas
    WHERE 
      idZona = ?
  `;
  const staffQueryResult = await queryAsync(staffQuery, [idZona]);
  
  if (staffQueryResult.length > 0) {
    let promoter = staffQueryResult[0].promotor || null;
    //let supervicion = staffQueryResult[0].supervisor || null;
    if (supervisorsList.includes(promoter)) {
      //1. Obtener los IDs de las zonas que le pertenecen al (la) supervisor(a)
      const supervisorZonesQuery = `SELECT idZona FROM zonas WHERE supervisor = ?`;
      const supervisorZonesResult = await queryAsync(supervisorZonesQuery, [promoter]);
      //console.log('zonas del supervisor: ', supervisorZonesResult);

      let expectedByZone = 0; //esperado por zona
      let paidByZone = 0;//pagado por zona
      let totalGeneral = 0;
      let supervisionCommission = 0;
      let totalCreditAmountAllZones = 0;
      let percentagePaid = 0;

      //Recorrer cada zona del supervisor(a)
      for (const zone of supervisorZonesResult) {
        const zoneId = zone.idZona;

        //Consulta para obtener el dinero total que se debe de dar en la semana
        const expectedMoneyQuery = `
          SELECT SUM(cantidad) as totalCantidad
          FROM pagos p
          INNER JOIN creditos c ON p.idCredito = c.idCredito
          INNER JOIN clientes cl ON c.idCliente = cl.idCliente
          WHERE
            c.estado IN ('activo', 'pagado')
            AND cl.idZona = ?
            AND fechaEsperada BETWEEN ? AND ?
          `;
        const expectedMoneyResult = await queryAsync(expectedMoneyQuery, [zoneId, startDate, endDate]);
        const expectedTotal = Number(expectedMoneyResult[0].totalCantidad) || 0;

        expectedByZone += expectedTotal;
        console.log('esperado por zona: ', expectedByZone);

        //Consulta para obtener el dinero pagado realmente
        const moneyPaidQuery = `
          SELECT SUM(cantidadPagada) as totalPagado,
          SUM(extras) as totalExtras
          FROM pagos p
          INNER JOIN creditos c ON p.idCredito = c.idCredito
          INNER JOIN clientes cl ON c.idCliente = cl.idCliente
          WHERE
            c.estado IN ('activo', 'pagado')
            AND cl.idZona = ?
            AND p.fechaPagada BETWEEN ? AND ?
            AND p.estado IN ('pagado', 'incompleto', 'pagadoAtrasado', 'atraso')
        `;
        const moneyPaidResult = await queryAsync(moneyPaidQuery, [zoneId, startDate, endDate]);
        const totalPaid = Number(moneyPaidResult[0]?.totalPagado) || 0;
        const totalExtras = Number(moneyPaidResult[0]?.totalExtras) || 0;
        //console.log('totalExtras: ', totalExtras);
        totalGeneral = totalPaid + totalExtras;
        paidByZone += totalGeneral;
        console.log('pagado realmente: ', paidByZone);

        //Obtener la suma de los montos del credito que prestaron en la semana
        const creditAmountQuery = `
          SELECT SUM(monto) AS total
          FROM creditos c
          INNER JOIN clientes cl ON c.idCliente = cl.idCliente
          INNER JOIN zonas z ON cl.idZona = z.idZona
          WHERE
            c.estado = 'activo'
            AND c.fechaEntrega BETWEEN ? AND ?
            AND z.idZona = ?
        `;
        const totalCreditAmountResult = await queryAsync(creditAmountQuery, [startDate, endDate, zoneId]);
        const totalCreditAmountByZone = Number(totalCreditAmountResult[0]?.total) || 0; //representa lo de una zona
        totalCreditAmountAllZones += totalCreditAmountByZone; //representa la suma de las zonas
        console.log('total de creditos dados en la semana por todas las zonas: ', totalCreditAmountAllZones);
      }

      //Tengo que calcular que porcentaje representa lo que se pago de lo que realmente se tuvo que haber pagado = percentagePaid
      percentagePaid = Number(((paidByZone / expectedByZone) * 100).toFixed(2));
      console.log('porcentaje que se pago: ', percentagePaid)

      //Calcular la comision del supervisor(a)
      if (percentagePaid >= 100) { //Es decir 100% o mas -> si percentagePaid = 100 o mas
        supervisionCommission = (totalCreditAmountAllZones * 6) / 100;
      } else if (percentagePaid >= 95 && percentagePaid <= 99.99) {
        supervisionCommission = (totalCreditAmountAllZones * 5) / 100; //supervisionComission = (totalCreditosZonas * 5) 7 100
      }  else if (percentagePaid >= 90 && percentagePaid <= 94.99) {
        supervisionCommission = (totalCreditAmountAllZones * 4) / 100;
      } else if (percentagePaid >= 85 && percentagePaid <= 89.99) {
        supervisionCommission = (totalCreditAmountAllZones * 3) / 100;
      } else if (percentagePaid >= 80 && percentagePaid <= 84.99) {
        supervisionCommission = (totalCreditAmountAllZones * 2) / 100;
      } else if (percentagePaid >= 75 && percentagePaid <= 79.99) {
        supervisionCommission = (totalCreditAmountAllZones * 1) / 100;
      } else {
        supervisionCommission = 0;
      }

      console.log('supervision comision: ', supervisionCommission);
      console.log('comision supervisor: ', (supervisionCommission + collectionRate));
      return supervisionCommission + collectionRate;
    } 
  } else { 
    console.log('No hay registros para esta zona.')
  }
}

//Funcion para guardar el monto extra del formulario en comisiones
async function saveCommission({ total, promoter }) {

  // Validaciones
  if (!promoter || !promoter.trim()) {
    throw new Error('La descripción es obligatoria');
  }
  if (typeof total !== 'number' || isNaN(total)) {
    throw new Error('El total no es válido');
  }

  const insertEgreso = `
    INSERT INTO caja (fecha, tipoMovimiento, categoria, descripcion, monto)
    VALUES (NOW(), ?, ?, ?, ?)
  `;
  const result = await queryAsync(insertEgreso, ['egreso', 'comision', promoter, total]);
  console.log('result:', result);

  return result;
}


module.exports = { 
  getCommissionsByZone,
  saveCommission
};

