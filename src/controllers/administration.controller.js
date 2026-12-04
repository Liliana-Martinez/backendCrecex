const db = require('../db');

// Helper universal para queries
function queryAsync(query, params = []) {
  return new Promise((resolve, reject) => {
    db.query(query, params, (err, results) => {
      if (err) {
        return reject(err);
      }
      resolve(results);
    });
  });
}
//Verifica que no haya pagos en los creditos
const validarCancelacionCredito = async (idCredito) => {
    const pagos = await queryAsync(
        `
        SELECT idPago
        FROM pagos
        WHERE idCredito = ?
        AND cantidadPagada > 0
        LIMIT 1
        `,
        [idCredito]
    );
    if (pagos.length > 0) {
        throw new Error(
            'No es posible cancelar el crédito porque ya tiene pagos registrados.'
        );
    }
};
//Actualiza el estado de los pagos cuadndo se cancela el credito
const cancelarPagos = async (idCredito) => {
    await queryAsync(
        `
        UPDATE pagos
        SET estado = 'Cancelado'
        WHERE idCredito = ?
        `,
        [idCredito]
    );
};
//Actualiza el monto o semanas del credito
const updateCredit = async (req, res) => {
    try {

        const { idCredito, monto, semanas } = req.body;

        console.log('1. Obtener crédito');

        const credito = await obtenerCredito(idCredito);


        console.log('2. Validar modificación');

        await validarModificacionCredito(idCredito);


        console.log('3. Calcular abono');

        const abonoSemanal = calcularAbonoSemanal(
            monto,
            semanas
        );


        console.log('4. Actualizar pagos');

        await actualizarPagos(
            credito,
            monto,
            semanas,
            abonoSemanal
        );


        console.log('5. Obtener fecha vencimiento');

        const fechaVencimiento = await obtenerFechaVencimiento(
            idCredito
        );


        console.log('6. Actualizar crédito');

        await actualizarCredito(
            idCredito,
            monto,
            semanas,
            abonoSemanal,
            fechaVencimiento,
            credito.atrasos,
            credito.recargos
        );


        console.log('Crédito actualizado correctamente');


        res.json({
            success: true,
            message: 'Crédito actualizado correctamente'
        });


    } catch (error) {

        console.error(error);

        res.status(500).json({
            success: false,
            message: error.message
        });

    }
};
//Trae los datos del credito
const obtenerCredito = async (idCredito) => {
    const query = `
        SELECT
            idCredito,
            monto,
            semanas,
            abonoSemanal,
            fechaEntrega,
            fechaVencimiento,
            atrasos,
            recargos,
            efectivo
        FROM creditos
        WHERE idCredito = ?
    `;

    const creditos = await queryAsync(query, [idCredito]);

    if (!creditos.length) {
        throw new Error('El crédito no existe.');
    }

    return creditos[0];
};
//Verifica que no haya semana pagada, ya que solo se podra modificar si es nuevo el credito 
const validarModificacionCredito = async (idCredito) => {
    const query = `
        SELECT idPago
        FROM pagos
        WHERE idCredito = ?
        AND cantidadPagada > 0
        LIMIT 1
    `;
    const pagos = await queryAsync(query, [idCredito]);

    if (pagos.length > 0) {
        throw new Error(
            'No es posible modificar el crédito porque ya tiene pagos registrados.'
        );
    }
};
//Calcula el nuevo abono semanal que tendra el credit
const calcularAbonoSemanal = (monto,semanas) => {
    const montoNum = Number(monto);
    const semanasInt = Number(semanas);
    let factor;
    if (semanasInt === 12) {
        factor = 1.5;
    } else if (semanasInt === 16) {
        factor = 1.583;
    } else {
        throw new Error(
            'Solo se permiten créditos de 12 o 16 semanas'
        );
    }
    const totalAPagar = montoNum * factor;
    const abonoSemanal = Math.round(
        totalAPagar / semanasInt
    );
    return abonoSemanal;
};
//Actualiza el credito modificando, monto,semans, abonoSemanal y fecha veniciemt
const actualizarCredito = async (
    idCredito,
    monto,
    semanas,
    abonoSemanal,
    fechaVencimiento,
    atrasos,
    recargos
) => {

    const nuevoEfectivo =
        Number(monto) -
        Number(atrasos || 0) -
        Number(recargos || 0);

    const query = `
        UPDATE creditos
        SET
            monto = ?,
            semanas = ?,
            abonoSemanal = ?,
            fechaVencimiento = ?,
            efectivo = ?
        WHERE idCredito = ?
    `;

    await queryAsync(query, [
        monto,
        semanas,
        abonoSemanal,
        fechaVencimiento,
        nuevoEfectivo,
        idCredito
    ]);
};
//Actualiza si se cambia de 12 a 16 o de 16 a 12Semanas
const actualizarPagos = async (creditoAnterior,monto,semanas,abonoSemanal) => {
    const semanasNuevas = Number(semanas);
    const semanasActuales = Number(creditoAnterior.semanas);
    // Solo cambió el monto
    if (semanasActuales === semanasNuevas) {
        await actualizarCantidadPagos(
            creditoAnterior.idCredito,
            abonoSemanal
        );
        return;
    }
    // 12 -> 16 semanas
    if (
        semanasActuales === 12 &&
        semanasNuevas === 16
    ) {
        await actualizarCantidadPagos(
            creditoAnterior.idCredito,
            abonoSemanal
        );
        await agregarSemanas(
            creditoAnterior,
            abonoSemanal
        );
        return;
    }
    // 16 -> 12 semanas
    if (
        semanasActuales === 16 &&
        semanasNuevas === 12
    ) {
        await actualizarCantidadPagos(
            creditoAnterior.idCredito,
            abonoSemanal
        );
        await eliminarSemanasExtra(
            creditoAnterior.idCredito
        );
    }
};
//Calcular la fecha Vencimiento
const obtenerFechaVencimiento = async (idCredito) => {

    const query = `
        SELECT fechaEsperada
        FROM pagos
        WHERE idCredito = ?
        ORDER BY numeroSemana DESC
        LIMIT 1
    `;

    const result = await queryAsync(query, [idCredito]);

    if (!result.length) {
        throw new Error('No se encontró la última fecha de pago.');
    }

    return result[0].fechaEsperada;
};
//Actualiza cantidad pagada de todos los pagos del credito
const actualizarCantidadPagos = async (idCredito,abonoSemanal) => {
    const query = `
        UPDATE pagos
        SET cantidad = ?
        WHERE idCredito = ?
    `;
    await queryAsync(query, [
        abonoSemanal,
        idCredito
    ]);
};
//De las fechas que ya se habian creado las demanas agregan las faltantes ejem: de 12 pasa a 16 semanas
const agregarSemanas = async (credito,abonoSemanal) => {
    const pagosValues = [];
    // La semana 12 ya existe, obtenemos su fechaEsperada
    const [ultimoPago] = await queryAsync(`
        SELECT fechaEsperada
        FROM pagos
        WHERE idCredito = ?
        AND numeroSemana = 12
    `, [credito.idCredito]);

    if (!ultimoPago) {
        throw new Error('No se encontró la semana 12.');
    }
    const fechaBase = new Date(ultimoPago.fechaEsperada);
    for (let i = 13; i <= 16; i++) {

        fechaBase.setDate(fechaBase.getDate() + 7);

        const fechaPago = fechaBase
            .toISOString()
            .split('T')[0];

        pagosValues.push(
            `(${credito.idCredito},
              ${i},
              ${abonoSemanal},
              '${fechaPago}',
              NULL,
              'Pendiente')`
        );
    }
    const query = `
        INSERT INTO pagos
        (
            idCredito,
            numeroSemana,
            cantidad,
            fechaEsperada,
            cantidadPagada,
            estado
        )
        VALUES
        ${pagosValues.join(',')}
    `;

    await queryAsync(query);

};
//Se eliminan semanas si el credito era de 16 y pasa a 12
const eliminarSemanasExtra = async (
    idCredito
) => {

    const query = `
        DELETE FROM pagos
        WHERE idCredito = ?
        AND numeroSemana > 12
    `;

    await queryAsync(query, [idCredito]);

};
//Cuando cancela el credito
const cancelCredit = async (req, res) => {
    try {
        const { idCredito } = req.body;
        if (!idCredito) {
            return res.status(400).json({
                message: 'El id del crédito es obligatorio.'
            });
        }
        // Validar que no tenga pagos realizados
        await validarCancelacionCredito(idCredito);

        // Cancelar crédito
        await queryAsync(
            `
            UPDATE creditos
            SET estado = 'Cancelado'
            WHERE idCredito = ?
            `,
            [idCredito]
        );

        // Cancelar pagos relacionados
        await queryAsync(
        `
            UPDATE pagos
            SET estado = 'Cancelado'
            WHERE idCredito = ?
            `,
            [idCredito]
        );
        res.json({
            message: 'Crédito cancelado correctamente.'
        });
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: error.message
        });
    }
};


function obtenerSabadoAnterior() {
  const hoy = new Date();
  const sabadoAnterior = new Date(hoy);
  const day = hoy.getDay();
  const diffToSaturday = day + 1;
  sabadoAnterior.setDate(
    hoy.getDate() - diffToSaturday
  );
  sabadoAnterior.setHours(0, 0, 0, 0);
  return sabadoAnterior;
}
async function actualizarEstadosAtrasos() {
    try {
        const sabadoAnterior = obtenerSabadoAnterior();
        const fechaStr = sabadoAnterior.toISOString().split('T')[0];

        const query = `
            UPDATE pagos
            SET estado = 'atraso'
            WHERE fechaEsperada = ?
            AND estado IN ('falla', 'incompleto')
        `;

        const result = await queryAsync(query, [fechaStr]);

        const affectedRows = result?.affectedRows || 0;

        console.log(`Semana ${fechaStr} actualizada a 'atraso'`);

        return {
            success: true,
            affectedRows
        };

    } catch (error) {
        console.error('Error en actualizarEstadosAtrasos:', error);
        throw error;
    }
}


async function actualizarEstadosAdelantos() {
    try {
        const hoy = new Date();
        const sabadoAnterior = new Date(hoy);
        const day = hoy.getDay();
        const diffToSaturday = day + 1;

        sabadoAnterior.setDate(
            hoy.getDate() - diffToSaturday + 7
        );

        sabadoAnterior.setHours(0, 0, 0, 0);

        const fechaStr = sabadoAnterior.toISOString().split('T')[0];

        // Adelantado a pagado cuando cambia la semana
        const queryPagado = `
            UPDATE pagos
            SET estado = 'pagado',
                fechaPagada = CURDATE()
            WHERE fechaEsperada = ?
            AND estado = 'adelantado'
        `;

        const resultPagado = await queryAsync(queryPagado, [fechaStr]);

        // Adelantado incompleto a incompleto
        const queryIncompleto = `
            UPDATE pagos
            SET estado = 'incompleto'
            WHERE fechaEsperada = ?
            AND estado = 'adelantadoIncompleto'
        `;

        const resultIncompleto = await queryAsync(queryIncompleto, [fechaStr]);

        console.log(`Semana ${fechaStr} actualizada desde adelantados`);

        return {
            success: true,
            pagados: resultPagado?.affectedRows || 0,
            incompletos: resultIncompleto?.affectedRows || 0
        };

    } catch (error) {
        console.error('Error en actualizarEstadosAdelantos:', error);
        throw error;
    }
}


async function actualizarEstadosFalla() {
    try {
        const sabadoAnterior = obtenerSabadoAnterior();
        const fechaStr = sabadoAnterior.toISOString().split('T')[0];

        const query = `
            UPDATE pagos
            SET estado = 'falla'
            WHERE fechaEsperada = ?
            AND (estado = 'pendiente' OR estado = 'incompleto')
        `;

        const result = await queryAsync(query, [fechaStr]);

        const affectedRows = result?.affectedRows || 0;

        console.log(`Pagos actualizados a falla: ${affectedRows}`);
        console.log(`Semana ${fechaStr} marcada como falla`);

        return {
            success: true,
            affectedRows
        };

    } catch (error) {
        console.error('Error general en actualizarEstadosFalla:', error);
        throw error;
    }
}
const ejecutarAtrasos = async (req, res) => {
    try {
        const resultado = await actualizarEstadosAtrasos();

        return res.status(200).json({
            success: true,
            message: 'Proceso de atrasos ejecutado correctamente',
            affectedRows: resultado.affectedRows
        });

    } catch (error) {
        console.error('Error al ejecutar atrasos:', error);

        return res.status(500).json({
            success: false,
            message: 'Error al ejecutar el proceso de atrasos'
        });
    }
};


const ejecutarAdelantos = async (req, res) => {
    try {
        const resultado = await actualizarEstadosAdelantos();

        return res.status(200).json({
            success: true,
            message: 'Proceso de adelantos ejecutado correctamente',
            pagados: resultado.pagados,
            incompletos: resultado.incompletos
        });

    } catch (error) {
        console.error('Error al ejecutar adelantos:', error);

        return res.status(500).json({
            success: false,
            message: 'Error al ejecutar el proceso de adelantos'
        });
    }
};


const ejecutarFalla = async (req, res) => {
    try {
        const resultado = await actualizarEstadosFalla();

        return res.status(200).json({
            success: true,
            message: 'Proceso de falla ejecutado correctamente',
            affectedRows: resultado.affectedRows
        });

    } catch (error) {
        console.error('Error al ejecutar falla:', error);

        return res.status(500).json({
            success: false,
            message: 'Error al ejecutar el proceso de falla'
        });
    }
};

const deletePayment = async (req, res) => {
    const { idPago } = req.params;

    if (!idPago || isNaN(Number(idPago))) {
        return res.status(400).json({
            success: false,
            message: 'El ID del pago no es válido.'
        });
    }

    try {
        const sqlSelect = `
            SELECT
                idPago,
                cantidadPagada,
                extras,
                recargos,
                adeudo,
                fechaEsperada,
                fechaPagada
            FROM pagos
            WHERE idPago = ?
        `;

        db.query(sqlSelect, [idPago], (error, results) => {
            if (error) {
                console.error('Error al consultar el pago:', error);

                return res.status(500).json({
                    success: false,
                    message: 'Error al consultar el pago.'
                });
            }

            if (results.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'No se encontró el pago.'
                });
            }

            const pago = results[0];

            // Formatear fechas sin alterar el día por zona horaria
            const formatearFecha = (fecha) => {
                if (!fecha) return null;

                if (typeof fecha === 'string') {
                    return fecha.substring(0, 10);
                }

                const year = fecha.getFullYear();
                const month = String(fecha.getMonth() + 1).padStart(2, '0');
                const day = String(fecha.getDate()).padStart(2, '0');

                return `${year}-${month}-${day}`;
            };

            // Obtener el sábado que inicia la semana
            const obtenerInicioSemana = (fecha) => {
                const [year, month, day] = fecha.split('-').map(Number);

                const date = new Date(Date.UTC(year, month - 1, day));

                const diferencia = (date.getUTCDay() + 1) % 7;

                date.setUTCDate(date.getUTCDate() - diferencia);

                return date.toISOString().substring(0, 10);
            };

            const fechaEsperada = formatearFecha(pago.fechaEsperada);
            const fechaActual = formatearFecha(new Date());

            if (!fechaEsperada || !fechaActual) {
                return res.status(400).json({
                    success: false,
                    message: 'No se pudieron determinar las fechas del pago.'
                });
            }

            const inicioSemanaPago = obtenerInicioSemana(fechaEsperada);
            const inicioSemanaActual = obtenerInicioSemana(fechaActual);

            let estadoNuevo;
            let cantidadPagadaNueva;
            let fechaPagadaNueva = pago.fechaPagada;
            let esSemanaActual = false;

            const cantidadPagada = Number(pago.cantidadPagada) || 0;
            const extras = Number(pago.extras) || 0;

            // SEMANA ACTUAL
            if (inicioSemanaPago === inicioSemanaActual) {
                estadoNuevo = 'falla';
                cantidadPagadaNueva = 0;
                fechaPagadaNueva = '0000-00-00';
                esSemanaActual = true;
            }

            // SEMANA ANTERIOR
            else if (inicioSemanaPago < inicioSemanaActual) {
                estadoNuevo = 'atraso';

                // Descontar los extras antes de ponerlos en cero
                cantidadPagadaNueva = Math.max(
                    0,
                    cantidadPagada - extras
                );

                // Conservar la fecha original
                fechaPagadaNueva = pago.fechaPagada;
            }

            // SEMANA FUTURA / ADELANTADA
            else {
                estadoNuevo = 'pendiente';
                cantidadPagadaNueva = 0;
                fechaPagadaNueva = '0000-00-00';
            }

            const sqlUpdate = `
                UPDATE pagos
                SET
                    cantidadPagada = ?,
                    extras = 0,
                    tipoPago = 'efectivo',
                    estado = ?,
                    fechaPagada = ?,
                    adeudo = CASE
                        WHEN ? = 1 THEN 0
                        ELSE adeudo
                    END,
                    recargos = CASE
                        WHEN ? = 1 THEN 0
                        ELSE recargos
                    END
                WHERE idPago = ?
            `;

            const valores = [
                cantidadPagadaNueva,
                estadoNuevo,
                fechaPagadaNueva,
                esSemanaActual ? 1 : 0,
                esSemanaActual ? 1 : 0,
                idPago
            ];

            db.query(sqlUpdate, valores, (error, result) => {
                if (error) {
                    console.error('Error al actualizar el pago:', error);

                    return res.status(500).json({
                        success: false,
                        message: 'Error al actualizar el pago.'
                    });
                }

                if (result.affectedRows === 0) {
                    return res.status(404).json({
                        success: false,
                        message: 'No se pudo actualizar el pago.'
                    });
                }

                return res.status(200).json({
                    success: true,
                    message: 'Pago restablecido correctamente.',
                    idPago,
                    estado: estadoNuevo,
                    cantidadPagada: cantidadPagadaNueva,
                    extras: 0,
                    adeudo: esSemanaActual ? 0 : pago.adeudo,
                    tipoPago: 'efectivo',
                    recargos: esSemanaActual ? 0 : pago.recargos,
                    fechaPagada: fechaPagadaNueva
                });
            });
        });

    } catch (error) {
        console.error('Error en deletePayment:', error);

        return res.status(500).json({
            success: false,
            message: 'Error interno al actualizar el pago.'
        });
    }
};
module.exports = {
    updateCredit,
    cancelCredit,
    ejecutarAtrasos,
    ejecutarAdelantos,
    ejecutarFalla,
    deletePayment
};