import './styles.css';
import { mount } from './app';

const root = document.getElementById('app');
if (!root) throw new Error('缺少 #app 容器');
mount(root);
