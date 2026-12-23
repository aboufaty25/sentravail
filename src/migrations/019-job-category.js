const { addColumnIfMissing } = require('../config/migrate');

// Offers get a section (emploi, spontanee, concours, bourse, immigration). A contract
// type and a sector make no sense for a scholarship or an exam: both become optional.
module.exports.up = async (qi, DataTypes, sequelize) => {
  await addColumnIfMissing(qi, 'jobs', 'category', { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'emploi' });
  const { CONTRACT_TYPES } = require('../config/constants');
  await sequelize.query(`ALTER TABLE jobs MODIFY contractType ENUM(${CONTRACT_TYPES.map((c) => sequelize.escape(c)).join(', ')}) NULL`);
  await sequelize.query('ALTER TABLE jobs MODIFY sector VARCHAR(80) NULL');
};
